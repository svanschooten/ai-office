/** Rows as aligned columns, with a header; a cell stays on its row. */
export function table(
  rows: readonly Record<string, unknown>[]
): readonly string[] {
  const columns = Array.from(new Set(rows.flatMap(row => Object.keys(row))));
  const cells = [
    columns,
    ...rows.map(row =>
      columns.map(c => String(row[c] ?? '').replace(/\r?\n/g, ' '))
    ),
  ];
  const widths = columns.map((_, i) =>
    Math.max(...cells.map(line => line[i]!.length))
  );
  return cells.map(line =>
    line
      .map((cell, i) => cell.padEnd(widths[i]!))
      .join('  ')
      .trimEnd()
  );
}

/**
 * A text from a file anyone may have written, fit for a terminal: without the
 * characters that move the cursor, start a new line or reorder what is shown.
 */
export function printable(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');
}

/** The same for a text of more lines: a tab only says where to go on. */
export const printableText = (text: string): string[] =>
  text.split(/\r?\n/).map(line => line.split('\t').map(printable).join('\t'));

/** Why a file isn't in a save point, or shown. */
export const LEFT_OUT = {
  large: 'too large',
  secret: 'can hold keys',
  repository: 'a git repository of its own',
  unreadable: "can't be read",
} as const;

/** The first line of a text, cut to `max` characters. */
export function excerpt(text: string, max = 50): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** A text as one word of a shell command, in which nothing is run. */
export const shellQuoted = (value: string) =>
  `'${value.replace(/'/g, `'\\''`)}'`;
