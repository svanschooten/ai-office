/**
 * The end of a call inside one of its own arguments. A small model at times
 * closes an argument the way its server doesn't expect; the server then takes
 * the closing tags, and any call written after them, for the argument's text.
 */

/** Also as XML has it, `<parameter name="a">`: files hold such tags, too. */
const OPENING = /<parameter(?:=[\w-]+|\s[^>]*)?(?<!\/)>/g;
/**
 * The end of a call: both tags, and then the end of the text, of the call or
 * the start of another. Followed by anything else they are a file's own.
 */
const CLOSING =
  /\n?<\/parameter>\s*<\/function>(?=\s*(?:$|<\/?tool_call>|<function=))/g;
const CALL = /<function=([\w-]+)>/g;

/**
 * Arguments without the end of the call in them, and the tools of the calls
 * that were cut off with it: those never ran. Text about such calls stays: in
 * that, a tag is closed only where one was opened.
 */
export function withoutLeakedCalls<T>(args: T): { args: T; lost: string[] } {
  const lost: string[] = [];
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const end = endOfArgument(value);
      if (end === undefined) return value;
      for (const [, tool] of value.slice(end).matchAll(CALL)) lost.push(tool!);
      return value.slice(0, end);
    }
    if (Array.isArray(value)) return value.map(clean);
    if (
      typeof value === 'object' &&
      value !== null &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, clean(item)])
      );
    }
    return value;
  };
  return { args: clean(args) as T, lost: [...new Set(lost)] };
}

/** Where an argument ends that goes on with the end of its own call. */
function endOfArgument(text: string): number | undefined {
  for (const closing of text.matchAll(CLOSING)) {
    const before = text.slice(0, closing.index);
    const opened = before.match(OPENING)?.length ?? 0;
    const closed = before.match(/<\/parameter>/g)?.length ?? 0;
    if (opened <= closed) return closing.index;
  }
  return undefined;
}
