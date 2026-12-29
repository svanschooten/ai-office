/**
 * The line numbers `read_file` shows. An error names a line by its number, and
 * a model that has to count finds the wrong one. They are not part of the
 * file, so they are taken out again when a model copies them into a write.
 */
import * as path from 'path';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';

/** Prose: no error names a line of it, and numbers would end up in quotes. */
const PROSE: readonly string[] = [
  '.md',
  '.markdown',
  '.mdx',
  '.txt',
  '.rst',
  '.adoc',
];

const NUMBERED = /^ *(\d+)\|(?: |\r?$)/;

const isProse = (file: string) =>
  PROSE.includes(path.extname(file).toLowerCase());

/** The text with each line after its number, unless the file is prose. */
export function numbered(file: string, text: string): string {
  if (text === '' || isProse(file)) return text;
  const lines = text.split('\n');
  const last = lines.at(-1) === '' ? lines.pop() : undefined;
  const shown = lines.map((line, i) =>
    line === '' ? `${i + 1}|` : `${i + 1}| ${line}`
  );
  return [...shown, ...(last === undefined ? [] : [last])].join('\n');
}

/**
 * What a model means to write, without the line numbers it copied. When only
 * some lines have them it can't be told what belongs in the file: refused.
 */
export function withoutNumbers(file: string, text: string): string {
  if (isProse(file)) return text;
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
