/**
 * A position's `execution` in the text of its YAML. Edits change only the
 * lines concerned, so comments and the rest of the text stay as they are.
 */
import { isMap, isNode, isScalar, parseDocument, stringify } from 'yaml';

export type SandboxKey = 'network' | 'image' | 'browser_image';

/** What the text says; undefined when it can't be edited. */
export function sandboxOf(text: string): Record<SandboxKey, string> | undefined {
  const doc = parseDocument(text);
  if (doc.errors.length > 0 || !isMap(doc.contents)) return undefined;
  const execution = doc.contents.get('execution', true);
  const empty = execution === undefined || (isScalar(execution) && execution.value === null);
  if (!empty && !isMap(execution)) return undefined;
  const read = (key: SandboxKey) => {
    const value = doc.getIn(['execution', key]);
    return value === undefined || value === null ? '' : String(value);
  };
  return { network: read('network'), image: read('image'), browser_image: read('browser_image') };
}

/** The text with `execution.<key>` set, or removed when `value` is empty. */
export function setSandbox(text: string, key: SandboxKey, value: string): string {
  const doc = parseDocument(text);
  if ((sandboxOf(text)?.[key] ?? value) === value) return text;

  // What the result has to say, to check the edit of the lines against
  if (value === '') doc.deleteIn(['execution', key]);
  else if (isMap(doc.get('execution', true))) doc.setIn(['execution', key], value);
  else doc.set('execution', doc.createNode({ [key]: value }));
  const execution = doc.get('execution', true);
  if (isMap(execution) && execution.items.length === 0) doc.delete('execution');

  const edited = editLines(text, key, value);
  const same = (other: string) => {
    const parsed = parseDocument(other);
    return parsed.errors.length === 0 && JSON.stringify(parsed.toJS()) === JSON.stringify(doc.toJS());
  };
  // A layout the lines can't be edited in, such as `{ … }`, is written anew
  return edited !== undefined && same(edited) ? edited : doc.toString({ lineWidth: 0 });
}

/** Where the line holding `at` starts, and where the next one does. */
function lineAt(text: string, at: number) {
  const start = text.lastIndexOf('\n', at - 1) + 1;
  const end = text.indexOf('\n', at);
  return { start, next: end === -1 ? text.length : end + 1 };
}

function editLines(text: string, key: SandboxKey, value: string): string | undefined {
  const root = parseDocument(text).contents;
  if (!isMap(root)) return undefined;
  const block = root.items.find(p => isScalar(p.key) && p.key.value === 'execution');
  const written = value === '' ? '' : stringify(value, { lineWidth: 0 }).trimEnd();
  const ending = text.endsWith('\n') ? '' : '\n';

  if (block === undefined) return `${text}${ending}execution:\n  ${key}: ${written}\n`;
  const map = block.value;
  if (!isMap(map) || map.flow === true || !isScalar(block.key)) return undefined;
  const pair = map.items.find(p => isScalar(p.key) && p.key.value === key);

  if (pair !== undefined) {
    if (!isScalar(pair.key) || !isNode(pair.value)) return undefined;
    const [from, to] = [pair.value.range![0], pair.value.range![1]];
    if (value !== '') return text.slice(0, from) + written + text.slice(to);
    // The line goes; a comment on it stays
    const drop = (source: string, keyAt: number, after: number) => {
      const line = lineAt(source, keyAt);
      const comment = /#.*/.exec(source.slice(after, line.next))?.[0];
      const indent = source.slice(line.start, keyAt);
      const left = comment === undefined ? '' : `${indent}${comment}\n`;
      return source.slice(0, line.start) + left + source.slice(line.next);
    };
    const without = drop(text, pair.key.range![0], to);
    if (map.items.length > 1) return without;
    const at = block.key.range![0];
    return drop(without, at, block.key.range![1]);
  }

  const last = map.items.at(-1);
  if (last === undefined || !isScalar(last.key) || !isNode(last.value)) return undefined;
  const first = map.items[0]!.key;
  if (!isScalar(first)) return undefined;
  const indent = text.slice(lineAt(text, first.range![0]).start, first.range![0]);
  const end = lineAt(text, last.value.range![1] - 1).next;
  const before = text.slice(0, end);
  return `${before}${before.endsWith('\n') ? '' : '\n'}${indent}${key}: ${written}\n${text.slice(end)}`;
}
