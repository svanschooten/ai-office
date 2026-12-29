import { describe, expect, it } from 'vitest';
import { numbered, withoutNumbers } from '../../src/tools/line-numbers';

const code = "const a = 1;\n\nif (a) {\n  run('x| y');\n}\n";

describe('line numbers', () => {
  it('shows the number of each line of code, as an error names it', () => {
    expect(numbered('a.js', code)).toBe(
      "1| const a = 1;\n2|\n3| if (a) {\n4|   run('x| y');\n5| }\n"
    );
    expect(numbered('a.js', 'one')).toBe('1| one');
    expect(numbered('a.js', '')).toBe('');
  });

  it('leaves prose as it is', () => {
    expect(numbered('docs/Story.MD', 'a\nb\n')).toBe('a\nb\n');
    expect(withoutNumbers('a.md', '1| a\n2| b\n3| c')).toBe('1| a\n2| b\n3| c');
  });

  it('leaves the rows of a table as they are', () => {
    const rows = '1| a\n2| b\n3| c\n';
    for (const file of ['a.csv', 'a.TSV', 'a.psv']) {
      expect(numbered(file, rows)).toBe(rows);
      expect(withoutNumbers(file, rows)).toBe(rows);
    }
  });

  it.each([code, code.trimEnd(), code.replaceAll('\n', '\r\n')])(
    'takes copied numbers out again, to the letter',
    text => {
      expect(withoutNumbers('a.js', numbered('a.js', text))).toBe(text);
    }
  );

  it('takes them out of a part of a file', () => {
    expect(withoutNumbers('a.js', '37| a\n38|   b\n39| c')).toBe('a\n  b\nc');
  });

  it('refuses content with numbers on only some of its lines', () => {
    expect(() =>
      withoutNumbers('a.js', '1| a\n2| b\nnew line\n3| c\n')
    ).toThrow('without them');
    expect(() => withoutNumbers('a.js', '1| a\n2| b\n5| c\n')).toThrow(
      'without them'
    );
  });

  it("leaves lines that are the file's own", () => {
    for (const own of [
      code,
      '1| a\n2| b',
      '7| a\n7| b\n3| c',
      'x\ny\nz\nw\n1| a\n2| b\n3| c',
    ]) {
      expect(withoutNumbers('a.js', own)).toBe(own);
    }
  });
});
