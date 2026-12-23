/**
 * Reading text out of a web page. A page is written by someone else and can
 * be megabytes, so everything here goes through it once: the time it takes
 * grows with the page's size and no faster, whatever the page holds. A
 * pattern such as `/<[^>]+>/g` doesn't: on a run of `<` it looks through the
 * rest of the page again at each one, and the daemon does nothing else in
 * the meantime.
 */

/** Where a script or a style starts, tried at one place only. */
const CODE_START = /<(script|style)(?=[\s/>])/iy;

/** Where each of them ends, found from a given place on. */
const CODE_END = {
  script: /<\/script(?=[\s/>])/gi,
  style: /<\/style(?=[\s/>])/gi,
};

const TITLE_START = /<title(?=[\s/>])/i;
const TITLE_END = /<\/title(?=[\s/>])/gi;

/** Where `pattern`, which has the flag `g` or `y`, matches from `from` on. */
function matchFrom(
  pattern: RegExp,
  text: string,
  from: number
): RegExpExecArray | null {
  pattern.lastIndex = from;
  return pattern.exec(text);
}

/**
 * HTML with `separator` in the place of each tag, and without scripts and
 * styles. As in a browser, one that isn't closed runs to the end of the
 * page. A `<` that no `>` follows is text.
 */
function withoutTags(html: string, separator: string): string {
  const kept: string[] = [];
  // Up to where the page is dealt with
  let done = 0;
  let open = html.indexOf('<');
  while (open !== -1) {
    // `<>` is not a tag
    if (html[open + 1] === '>') {
      open = html.indexOf('<', open + 1);
      continue;
    }
    let from = open;
    const code = matchFrom(CODE_START, html, open)?.[1]?.toLowerCase();
    if (code === 'script' || code === 'style') {
      const end = matchFrom(CODE_END[code], html, open);
      if (end === null) {
        kept.push(html.slice(done, open));
        return kept.join('');
      }
      from = end.index;
    }
    const close = html.indexOf('>', from);
    // No tag ends after this one, so none is left
    if (close === -1) break;
    kept.push(html.slice(done, open), separator);
    done = close + 1;
    open = html.indexOf('<', done);
  }
  kept.push(html.slice(done));
  return kept.join('');
}

/** Text on one line, with single spaces. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** A page's text, on one line. */
export function cleanHtml(html: string): string {
  return oneLine(withoutTags(html, ' '));
}

/** HTML's text, without its tags. */
export function stripTags(html: string): string {
  return withoutTags(html, '').trim();
}

/** A page's title, or nothing if it has none. */
export function extractTitle(html: string): string {
  const start = TITLE_START.exec(html);
  if (start === null) return '';
  const from = html.indexOf('>', start.index);
  if (from === -1) return '';
  const end = matchFrom(TITLE_END, html, from);
  return end === null ? '' : oneLine(html.slice(from + 1, end.index));
}

/** Each text between `open` and the first `close` after it. */
export function allBetween(
  html: string,
  open: string,
  close: string
): string[] {
  const found: string[] = [];
  let start = html.indexOf(open);
  while (start !== -1) {
    const from = start + open.length;
    const end = html.indexOf(close, from);
    if (end === -1) break;
    found.push(html.slice(from, end));
    start = html.indexOf(open, end + close.length);
  }
  return found;
}

/** The first text between `open` and the first `close` after it. */
export function between(
  html: string,
  open: string,
  close: string
): string | undefined {
  const start = html.indexOf(open);
  if (start === -1) return undefined;
  const from = start + open.length;
  const end = html.indexOf(close, from);
  return end === -1 ? undefined : html.slice(from, end);
}
