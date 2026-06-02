import Mustache from 'mustache';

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
