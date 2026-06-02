import { describe, it, expect } from 'vitest';
import {
  renderTemplate,
  renderHtmlTemplate,
} from '../../src/shared/template-renderer';

describe('Template Renderer', () => {
  describe('renderTemplate (Markdown/Text)', () => {
    it('should render simple variables', () => {
      const template = 'Hello, {{name}}!';
      const view = { name: 'World' };
      expect(renderTemplate(template, view)).toBe('Hello, World!');
    });

    it('should NOT escape HTML characters', () => {
      const template = 'Code: {{code}}';
      const view = { code: 'if (a < b && c > d) return "OK";' };
      // Normal Mustache would escape < to &lt; and & to &amp;
      expect(renderTemplate(template, view)).toBe(
        'Code: if (a < b && c > d) return "OK";'
      );
    });

    it('should handle nested sections', () => {
      const template = 'Items:{{#items}}\n- {{.}}{{/items}}';
      const view = { items: ['a', 'b', 'c'] };
      expect(renderTemplate(template, view)).toBe('Items:\n- a\n- b\n- c');
    });

    it('should handle conditional sections', () => {
      const template = '{{#show}}Visible{{/show}}{{^show}}Hidden{{/show}}';
      expect(renderTemplate(template, { show: true })).toBe('Visible');
      expect(renderTemplate(template, { show: false })).toBe('Hidden');
    });
  });

  describe('renderHtmlTemplate', () => {
    it('should escape HTML characters', () => {
      const template = '<div>{{content}}</div>';
      const view = { content: '<b>bold</b> & "quoted"' };
      // It should escape (Mustache escapes / as &#x2F;)
      expect(renderHtmlTemplate(template, view)).toBe(
        '<div>&lt;b&gt;bold&lt;&#x2F;b&gt; &amp; &quot;quoted&quot;</div>'
      );
    });
  });
});
