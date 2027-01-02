/**
 * What a service says of itself is read by a model, so the user has to see all
 * of it: also the characters that are invisible or change the reading direction.
 * U+FE0F is left alone, as it is part of many ordinary emoji.
 */
const HIDDEN = /(?!\n|\t|\uFE0F)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

const code = (char: string) => `⟨U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`;

/** A text of more lines, with each hidden character shown by its number. */
export const visible = (text: string) => text.replace(/\r\n/g, '\n').replace(HIDDEN, code);

/** The same for a name or an address, which has no business having two lines. */
export const visibleLine = (text: string) => visible(text).replace(/[\n\t]/g, code);

/**
 * A value as JSON with every character in sight: none that is hidden,
 * reorders the text or breaks a line. It is core's `visibleJson`, as the web
 * UI imports the contract alone; a test holds the two together.
 */
export const visibleJson = (value: unknown): string =>
  JSON.stringify(value, null, 2).replace(/(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, hidden =>
    Array.from({ length: hidden.length }, (_, i) => `\\u${hidden.charCodeAt(i).toString(16).padStart(4, '0')}`).join('')
  );

const SERVICES: Record<string, string> = {
  'https://api.githubcopilot.com': 'GitHub',
  'https://gitlab.com': 'GitLab',
  'https://gmailmcp.googleapis.com': 'Gmail',
  'https://calendarmcp.googleapis.com': 'Google Calendar',
};

/** The service an address is of, if it is one the office knows. */
export const serviceOf = (url: string | undefined): string | undefined =>
  url !== undefined && URL.canParse(url) ? SERVICES[new URL(url).origin] : undefined;

const HOME = /^(localhost|127\..*|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\..*|\[::1\]|\[f[cd].*|.*\.(local|lan|home|internal))$/;

/** Whether an address looks like one on the user's own network: the office decides. */
export function atHome(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === 'http:' || (protocol === 'https:' && HOME.test(hostname));
}
