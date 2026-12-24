/** How a message template will read, with the names of its fields as values. */
import Mustache from 'mustache';

type Token = [type: string, value: string, start: number, end: number, inner?: Token[]];

/** Every name the template uses, also inside lists. */
function names(tokens: Token[]): string[] {
  return tokens.flatMap(([type, value, , , inner]) => [
    ...(['name', '&', '{', '#', '^'].includes(type) && value !== '.' ? [value] : []),
    ...(Array.isArray(inner) ? names(inner) : []),
  ]);
}

export type Preview = { markdown: string } | { error: string };

/** `empty` names the fields to leave out, to see what stands in for them. */
export function previewMessage(source: string, empty: readonly string[] = []): Preview {
  // The front matter names fields; it is not sent
  const template = source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  try {
    const view = Object.fromEntries(
      names(Mustache.parse(template) as Token[])
        .filter(name => !empty.includes(name))
        .map(name => [name, `‹${name}›`])
    );
    // Markdown, so nothing is escaped, as when the office sends it
    return { markdown: Mustache.render(template, view, {}, { escape: String }) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
