/**
 * The line numbers `read_file` shows. An error names a line by its number, and
 * a model that has to count finds the wrong one. They are not part of the
 * file, so they are taken out again when a model copies them into a write.
 */
import * as path from 'path';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';

/**
 * Prose and tables: no error names a line of prose, and its numbers would end
 * up in quotes; the rows of a table can begin with a number of their own.
 */
const PLAIN: readonly string[] = [
  '.md',
  '.markdown',
  '.mdx',
  '.txt',
  '.rst',
  '.adoc',
  '.csv',
  '.tsv',
  '.psv',
];

const NUMBERED = /^ *(\d+)\|(?: |\r?$)/;

const isPlain = (file: string) =>
  PLAIN.includes(path.extname(file).toLowerCase());

/** The text with each line after its number, unless the file is prose or a table. */
export function numbered(file: string, text: string): string {
  if (text === '' || isPlain(file)) return text;
  const lines = text.split('\n');
  const last = lines.at(-1) === '' ? lines.pop() : undefined;
  const shown = lines.map((line, i) =>
    line === '' ? `${i + 1}|` : `${i + 1}| ${line}`
  );
  return [...shown, ...(last === undefined ? [] : [last])].join('\n');
}

/**
 * What a model means to write, without the line numbers it copied. When some
 * lines have none, but half or more do, it can't be told what belongs in the
 * file: refused. On fewer lines they are taken for the file's own.
 */
export function withoutNumbers(file: string, text: string): string {
  if (isPlain(file)) return text;
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const numbers = lines.flatMap(line => {
    const found = NUMBERED.exec(line)?.[1];
    return found === undefined ? [] : [Number(found)];
  });
  // One or two such lines can be the file's own
  if (numbers.length < 3 || numbers.length * 2 < lines.length) return text;
  const inOrder = numbers.every((n, i) => i === 0 || n > numbers[i - 1]!);
  if (!inOrder) return text;
  const whole =
    numbers.length === lines.length &&
    numbers.every((n, i) => n === numbers[0]! + i);
  if (!whole) {
    throw new AIOfficeError(
      `Nothing was written: the content has line numbers in it, such as "${numbers[0]}| ". read_file shows them, but they are not in the file. Give the whole content again without them.`
    );
  }
  return text
    .split('\n')
    .map(line => line.replace(NUMBERED, ''))
    .join('\n');
}
