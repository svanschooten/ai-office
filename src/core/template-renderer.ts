import Mustache from 'mustache';
import { ConfigurationError } from './errors';

/**
 * Utility for rendering Mustache templates.
 * By default, it does NOT escape HTML characters, as most of our communication
 * is in Markdown or plain text where characters like '&' and '<' should be preserved.
 */
export function renderTemplate(
  template: string,
  view: Record<string, unknown>
): string {
  return Mustache.render(
    template,
    view,
    {},
    {
      escape: (text: string) => text,
    }
  );
}

/**
 * Utility for rendering Mustache templates WITH HTML escaping.
 * Use this if you are generating HTML content.
 */
export function renderHtmlTemplate(
  template: string,
  view: Record<string, unknown>
): string {
  return Mustache.render(template, view);
}

type Token = [string, string, number, number, Token[]?, ...unknown[]];

/** The variable names a Mustache template reads, outside of lists. */
export function templateVariables(template: string): string[] {
  const names = new Set<string>();
  const walk = (tokens: Token[], inSection: boolean) => {
    for (const [type, value, , , children] of tokens) {
      // Names inside a section may belong to the section's items
      if (['name', '&', '#', '^'].includes(type) && !inSection) {
        if (value !== '.') names.add(value.split('.')[0]!);
      }
      if (Array.isArray(children)) {
        walk(children, inSection || type === '#');
      }
    }
  };
  try {
    walk(Mustache.parse(template) as Token[], false);
  } catch (error) {
    throw new ConfigurationError(
      `Not a valid template: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  return Array.from(names);
}
