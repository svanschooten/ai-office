/** Rows as aligned columns, with a header. */
export function table(
  rows: readonly Record<string, unknown>[]
): readonly string[] {
  const columns = Array.from(new Set(rows.flatMap(row => Object.keys(row))));
  const cells = [
    columns,
    ...rows.map(row => columns.map(c => String(row[c] ?? ''))),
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

/**
 * What drives a terminal, save newlines and tabs; first, to be kept, the
 * colour codes the CLI itself writes.
 */
const CONTROL =
  // eslint-disable-next-line no-control-regex -- control characters are its job
  /(\u001b\[(?:1|2|22|39|[39][0-7])m)|(?![\n\t])[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;

/**
 * Text on its way to a terminal. Much of it is written by agents, who could
 * else clear the screen, set the clipboard or hide what stands there.
 */
export function terminalSafe(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(CONTROL, (_, colour: string | undefined) => colour ?? '?');
}

/**
 * JSON that means the same, with the characters `JSON.stringify` leaves as
 * they are, but a terminal acts on, written as escapes.
 */
export function escapeJson(json: string): string {
  return json.replace(
    /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

/** The first line of a text, cut to `max` characters. */
export function excerpt(text: string, max = 50): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
