/**
 * Reads the text of a git settings file. By the office itself, as it is asked
 * for each file that a worker writes, and git may not be installed.
 */

export interface GitSetting {
  /** Section and key in small letters, without what a section is about. */
  name: string;
  value: string;
}

const SECTION = /^\s*\[\s*([\w.-]+)\s*(?:"(?:[^"\\]|\\.)*")?\s*\]/;
const KEY = /^\s*([A-Za-z][\w-]*)\s*=/;
const ESCAPED: Record<string, string> = { n: '\n', t: '\t', b: '\b' };

/** The settings with a value, in their order. */
export function gitSettings(text: string): GitSetting[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const found: GitSetting[] = [];
  let section = '';
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    // A setting may follow on the same line
    for (let head; (head = SECTION.exec(line)) !== null;) {
      section = head[1]!.toLowerCase();
      line = line.slice(head[0].length);
    }
    const key = KEY.exec(line);
    if (key === null) continue;
    line = line.slice(key[0].length).trimStart();
    let value = '';
    /** How much of the value stays: spaces at its end don't, unless quoted. */
    let kept = 0;
    let quoted = false;
    for (let at = 0; at < line.length; at++) {
      const char = line[at]!;
      if (char === '\\') {
        if (at === line.length - 1) {
          // It goes on in the next line
          line = lines[++i] ?? '';
          at = -1;
          continue;
        }
        const next = line[++at]!;
        value += ESCAPED[next] ?? next;
        kept = value.length;
      } else if (char === '"') {
        quoted = !quoted;
        kept = value.length;
      } else if (!quoted && (char === '#' || char === ';')) {
        break;
      } else {
        value += char;
        if (quoted || !/\s/.test(char)) kept = value.length;
      }
    }
    found.push({
      name: `${section}.${key[1]!.toLowerCase()}`,
      value: value.slice(0, kept),
    });
  }
  return found;
}
