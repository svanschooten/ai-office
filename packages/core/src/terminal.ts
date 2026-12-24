/** What keeps text others wrote, such as agents, from driving a terminal. */

/**
 * What drives a terminal, save newlines and tabs; first, to be kept, the
 * colour codes the office writes itself. Not black (30) or white (37), which
 * hide text on a background of that colour.
 */
const CONTROL =
  // eslint-disable-next-line no-control-regex -- control characters are its job
  /(\u001b\[(?:1|2|22|39|3[1-6]|90)m)|(?![\n\t])[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;

/**
 * Text on its way to a terminal, which could else clear the screen, set the
 * clipboard or hide what stands there. A colour or style it leaves open is
 * ended with it.
 */
export function terminalSafe(text: string): string {
  let colour = false;
  let weight = false;
  const safe = text
    .replace(/\r\n/g, '\n')
    .replace(CONTROL, (_, style: string | undefined) => {
      if (style === undefined) return '?';
      const code = Number(style.slice(2, -1));
      if (code === 1 || code === 2) weight = true;
      else if (code === 22) weight = false;
      else colour = code !== 39;
      return style;
    });
  return `${safe}${colour ? '\u001b[39m' : ''}${weight ? '\u001b[22m' : ''}`;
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
