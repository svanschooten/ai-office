/**
 * A position template as a form edits it: the text of its YAML stays the
 * source. An edit changes only the lines concerned, so comments and the rest
 * of the text stay as they are.
 */
import {
  Document,
  isMap,
  isNode,
  isScalar,
  isSeq,
  Lexer,
  parseDocument,
  Scalar,
  stringify,
  YAMLMap,
  type Pair,
  type YAMLSeq,
} from 'yaml';

export type Path = readonly (string | number)[];
export type Fields = Record<string, unknown>;

/** What the text says; undefined when it isn't a map that can be read. */
export function readTemplate(text: string): Fields | undefined {
  try {
    const doc = parseDocument(text);
    if (doc.errors.length > 0 || !isMap(doc.contents)) return undefined;
    return doc.toJS() as Fields;
  } catch {
    return undefined;
  }
}

/** Without what says nothing: empty groups, and keys without a value. */
export function bare(fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([key, value]) => {
      const left = isFields(value) ? bare(value) : value;
      const empty = left === null || left === undefined || (isFields(left) && Object.keys(left).length === 0);
      return empty ? [] : [[key, left]];
    })
  );
}

const isFields = (v: unknown): v is Fields =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface Edit {
  path: Path;
  /** Undefined takes it out. */
  value: unknown;
}

/** The edits that make `after` of `before`, each as small as it can be. */
export function editsOf(before: unknown, after: unknown, path: Path = []): Edit[] {
  if (same(before, after)) return [];
  if (isFields(before) && isFields(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key =>
      editsOf(before[key], after[key], [...path, key])
    );
  }
  if (Array.isArray(before) && Array.isArray(after) && [...before, ...after].every(isFields)) {
    if (before.length === after.length) {
      return before.flatMap((row, i) => editsOf(row, after[i], [...path, i]));
    }
    // One row taken out, or added at the end
    const at = before.findIndex((row, i) => !same(row, after[i]));
    if (same(before.filter((_, i) => i !== at), after)) {
      return [{ path: after.length === 0 ? path : [...path, at], value: undefined }];
    }
    if (before.length > 0 && same(after.slice(0, -1), before)) {
      return [{ path: [...path, before.length], value: after.at(-1) }];
    }
  }
  return [{ path, value: after }];
}

/** The text with the edits made; undefined when one can't be. */
export function editTemplate(text: string, edits: readonly Edit[]): string | undefined {
  try {
    return edits.reduce((source, edit) => editOne(source, edit), text);
  } catch {
    return undefined;
  }
}

function editOne(text: string, { path, value }: Edit): string {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) throw new Error('not valid YAML');
  change(doc, path, value);
  const wanted = doc.toJS() as unknown;
  const written = doc.toString(styleOf(text));
  const kept = comments(written);

  // From the fewest lines to the most; what comes out is read back, as a
  // layout may be one these edits don't expect
  for (let depth = path.length; depth > 0; depth--) {
    const edited = editLines(text, doc, path.slice(0, depth));
    if (edited === undefined) continue;
    const result = parseDocument(edited);
    if (
      result.errors.length === 0 &&
      same(result.toJS(), wanted) &&
      holds(comments(edited), kept)
    ) {
      return edited;
    }
  }
  // The whole file, written anew
  return written;
}

/** How the text writes lists and maps on one line: `[a]` or `[ a ]`. */
const styleOf = (text: string) => ({
  lineWidth: 0,
  flowCollectionPadding: /[[{] \S/.test(text),
});

/** Make the edit in the document, keeping the nodes that stay. */
function change(doc: Document, path: Path, value: unknown): void {
  const node = doc.getIn(path, true);
  if (value === undefined) {
    doc.deleteIn(path);
    // What holds nothing now says nothing
    for (let up = path.slice(0, -1); up.length > 0; up = up.slice(0, -1)) {
      const parent = doc.getIn(up, true);
      if (!isMap(parent) || parent.items.length > 0 || typeof up.at(-1) === 'number') break;
      doc.deleteIn(up);
    }
  } else if (isScalar(node) && !Array.isArray(value) && !isFields(value)) {
    node.value = value;
  } else if (isSeq(node) && Array.isArray(value) && !value.some(v => typeof v === 'object')) {
    // Items that stay keep their comments
    const left = [...node.items];
    (node as YAMLSeq<unknown>).items = value.map(item => {
      const at = left.findIndex(n => isScalar(n) && n.value === item);
      return at === -1 ? doc.createNode(item) : left.splice(at, 1)[0];
    });
  } else {
    // A parent that is there but empty, as in `limits:`, gives way
    for (let i = 1; i < path.length; i++) {
      const parent = doc.getIn(path.slice(0, i), true);
      if (parent !== undefined && isScalar(parent) && parent.value === null) {
        doc.deleteIn(path.slice(0, i));
      }
    }
    // `{}` becomes lines of its own
    const parent = doc.getIn(path.slice(0, -1), true);
    if (isMap(parent) && parent.items.length === 0) parent.flow = false;
    doc.setIn(path, doc.createNode(value));
  }
}

/** The comments of a text, each once for every time it is there. */
function comments(text: string): string[] {
  const found: string[] = [];
  let before = '';
  for (const token of new Lexer().lex(text)) {
    // A scalar comes after a marker, and may start with a # as well
    if (token.startsWith('#') && before !== '\x1f') found.push(token.trim());
    before = token;
  }
  return found;
}

function holds(all: string[], some: string[]): boolean {
  const left = [...all];
  return some.every(comment => {
    const at = left.indexOf(comment);
    if (at !== -1) left.splice(at, 1);
    return at !== -1;
  });
}

type Entry = Pair<Scalar, unknown>;
function entryOf(map: unknown, key: unknown): Entry | undefined {
  if (!isMap(map)) return undefined;
  const entry = map.items.find(p => (isScalar(p.key) ? p.key.value : p.key) === key);
  // An entry that was set has its key as it was given
  if (entry !== undefined && !isScalar(entry.key)) entry.key = new Scalar(entry.key);
  return entry as Entry | undefined;
}

/** Where the line holding `at` starts, and where the next one does. */
function lineAt(text: string, at: number) {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const end = text.indexOf('\n', at);
  return { start, next: end === -1 ? text.length : end + 1 };
}

/** Where the lines of an entry end, without the empty ones after it. */
function endOf(text: string, entry: Entry): number {
  const from = entry.key.range![0];
  const value = entry.value;
  const to = isNode(value) && value.range ? value.range[1] : entry.key.range![1];
  const last = text.slice(from, to).trimEnd().length;
  return lineAt(text, from + Math.max(0, last - 1)).next;
}

/** An entry as lines, indented as its key was or will be. */
function lines(entry: Entry, indent: string, style: ReturnType<typeof styleOf>): string {
  const { commentBefore, spaceBefore } = entry.key;
  // What stands before the key is not part of its lines
  entry.key.commentBefore = null;
  entry.key.spaceBefore = false;
  const doc = new Document();
  const map = new YAMLMap();
  map.items.push(entry);
  doc.contents = map as never;
  const written = doc.toString(style);
  entry.key.commentBefore = commentBefore ?? null;
  entry.key.spaceBefore = spaceBefore ?? false;
  return written.replace(/\n(?=[^\n])/g, `\n${indent}`);
}

/**
 * The text with the entry at `path` as `changed` has it: another value, no
 * longer there, or new. Undefined where the layout doesn't allow it.
 */
function editLines(text: string, changed: Document, path: Path): string | undefined {
  const doc = parseDocument(text);
  const key = path.at(-1)!;
  const [holder, next] = [doc, changed].map(d =>
    path.length === 1 ? d.contents : d.getIn(path.slice(0, -1), true)
  );
  if (!isMap(holder) || holder.flow === true || holder.items.length === 0) return undefined;
  const [now, then] = [entryOf(holder, key), entryOf(next, key)];
  const indentOf = (entry: Entry) => {
    const at = entry.key.range![0];
    return ' '.repeat(at - lineAt(text, at).start);
  };

  if (now === undefined) {
    const last = holder.items.at(-1) as Entry;
    if (then === undefined || !isScalar(last.key)) return undefined;
    // At the end of the file, or after the last one beside it
    const at = path.length === 1 ? text.length : endOf(text, last);
    const before = text.slice(0, at);
    const ending = before === '' || before.endsWith('\n') ? '' : '\n';
    const indent = indentOf(holder.items[0] as Entry);
    return `${before}${ending}${indent}${lines(then, indent, styleOf(text))}${text.slice(at)}`;
  }

  const from = now.key.range![0];
  const { start } = lineAt(text, from);
  const end = endOf(text, now);
  if (then === undefined) {
    const indent = text.slice(start, from);
    if (indent.trim() !== '') return undefined;
    // A comment on a value of one line stays, as does one on the key
    const after = isScalar(now.value) && now.value.range ? now.value.range[1] : now.key.range![1];
    const comment = /^:?\s*(#.*)/.exec(text.slice(after, lineAt(text, from).next))?.[1];
    return text.slice(0, start) + (comment === undefined ? '' : `${indent}${comment}\n`) + text.slice(end);
  }
  if (isScalar(now.value) && isScalar(then.value) && now.value.range) {
    const [a, b] = now.value.range;
    const value = then.value.value;
    const plain = (v: unknown) => typeof v !== 'string' || !v.includes('\n');
    if (b > a && plain(value) && !text.slice(a, b).includes('\n')) {
      const scalar = new Scalar(value);
      // Its quotes stay, unless what it said needed them, as `npm ` does
      const old = now.value.value;
      const chosen = typeof old === 'string' && !/^["']/.test(stringify(old));
      if (typeof value === 'string' && chosen && now.value.type) scalar.type = now.value.type;
      return text.slice(0, a) + stringify(scalar, { lineWidth: 0 }).trimEnd() + text.slice(b);
    }
  }
  return text.slice(0, from) + lines(then, indentOf(now), styleOf(text)) + text.slice(end);
}
