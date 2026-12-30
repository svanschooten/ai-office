/**
 * Changing a YAML file the way a person would: the comments, key order and
 * formatting of what is not changed stay as they were.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { canonicalJson } from '../events';
import { ConfigurationError, errorMessage } from '../errors';

type Key = string;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

/**
 * What is wrong with a YAML file and where, without the lines the parser
 * quotes: they can hold a secret, and this goes to logs and notices.
 */
export function yamlProblem(error: unknown): string {
  if (error instanceof Error && error.name === 'YAMLParseError') {
    return error.message.split('\n', 1)[0]!.replace(/:$/, '');
  }
  // The rest of it is the value itself, one that starts with `*`
  if (error instanceof ReferenceError) {
    return 'A value that starts with * names an anchor that is not there; put it in quotes if it is text';
  }
  return errorMessage(error);
}

/** The file as a document to change; a missing or empty one is `{}`. */
export function parseYamlDocument(
  source: string,
  file = 'the file'
): yaml.Document {
  const doc: yaml.Document = yaml.parseDocument(source);
  if (doc.errors.length > 0) {
    throw new ConfigurationError(
      `Cannot change ${file}: it is not valid YAML. ${yamlProblem(doc.errors[0])}`
    );
  }
  if (!yaml.isMap(doc.contents)) doc.contents = doc.createNode({});
  return doc;
}

/**
 * Merge `patch` into the document, as a JSON merge patch (RFC 7386): an
 * object merges into the map at its key, `null` removes the key, and any
 * other value (arrays included) replaces it.
 */
export function mergeIntoDocument(
  doc: yaml.Document,
  patch: Record<string, unknown>,
  at: Key[] = []
): void {
  for (const [key, value] of Object.entries(patch)) {
    const keyPath = [...at, key];
    if (value === null) {
      if (doc.hasIn(keyPath)) doc.deleteIn(keyPath);
    } else if (isPlainObject(value)) {
      if (!yaml.isMap(doc.getIn(keyPath, true))) {
        doc.setIn(keyPath, doc.createNode({}));
      }
      mergeIntoDocument(doc, value, keyPath);
    } else {
      setChanged(doc, keyPath, value);
    }
  }
}

/**
 * Make the document's top-level entries those of `data`: keys missing from
 * it are removed, and changed entries are replaced whole. Entries that did
 * not change keep their comments.
 */
export function replaceInDocument(
  doc: yaml.Document,
  data: Record<string, unknown>,
  at: Key[] = []
): void {
  const node = at.length === 0 ? doc.contents : doc.getIn(at, true);
  const current = yaml.isMap(node) ? (node.toJSON() as object) : {};
  for (const key of Object.keys(current)) {
    if (!(key in data)) doc.deleteIn([...at, key]);
  }
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    setChanged(doc, [...at, key], value);
  }
}

/** Set a value unless it is already there, so its node keeps its comments. */
function setChanged(doc: yaml.Document, keyPath: Key[], value: unknown) {
  const node = doc.getIn(keyPath, true);
  const current = yaml.isNode(node) ? node.toJSON() : node;
  if (current !== undefined && canonicalJson(current) === canonicalJson(value))
    return;
  doc.setIn(keyPath, value);
}

/** The document as plain data. */
export function documentData(doc: yaml.Document): Record<string, unknown> {
  return (doc.toJS() ?? {}) as Record<string, unknown>;
}

/**
 * Write a file all at once: a new file next to it, renamed over it, so a
 * crash leaves the old or the new content and never part of either. `mode`
 * is applied before any content is written.
 */
export function writeFileAtomic(
  filePath: string,
  content: string,
  mode = 0o600
): void {
  const tmp = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`
  );
  try {
    fs.writeFileSync(tmp, content, {
      encoding: 'utf8',
      mode,
      flag: 'wx',
      flush: true, // on the disk before the name is, for when the power fails
    });
    fs.chmodSync(tmp, mode); // in case the umask stripped bits we asked for
    fs.renameSync(tmp, filePath);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

/** The file's text, or an empty document when there is none. */
export function readYamlSource(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}
