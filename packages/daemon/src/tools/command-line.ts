/**
 * A command line as its words, the way a shell splits it: on spaces, except in
 * quotes. Nothing is expanded, as no shell runs it. `undefined` for a line that
 * means something else without one: a pipe, a redirect, a second command, a
 * variable, or a quote that isn't closed.
 */
export function commandWords(line: string): string[] | undefined {
  const words: string[] = [];
  let word: string | undefined;
  let quote: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const char = line.charAt(i);
    const next = line.charAt(i + 1);
    if (
      quote !== "'" &&
      (char === '`' || (char === '$' && /[\w({]/.test(next)))
    )
      return undefined;
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      else if (quote === '"' && char === '\\' && /["\\$`]/.test(next)) {
        word += next;
        i++;
      } else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= '';
    } else if (/[|&;<>()\n\r]/.test(char)) return undefined;
    else if (/\s/.test(char)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else if (char === '\\' && next !== '') {
      word = (word ?? '') + next;
      i++;
    } else word = (word ?? '') + char;
  }
  if (quote !== undefined) return undefined;
  if (word !== undefined) words.push(word);
  return words;
}

/** Programs that only look around. */
const LOOKS = /^(ls|git|pwd|cat|head|tail|grep|find|echo|which|wc)$/;

/**
 * Whether a command looks around or tries something out, such as `ls` or
 * `node -e …`, rather than running something that is there to be run again.
 */
export function isScratch([program = '', ...args]: readonly string[]): boolean {
  if (LOOKS.test(program)) return true;
  if (/^python[\d.]*$/.test(program)) return args[0] === '-c';
  return (
    program === 'node' && /^(-e|--eval|-p|-pe|--print)(=|$)/.test(args[0] ?? '')
  );
}
