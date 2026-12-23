import { describe, expect, it } from 'vitest';
import { cleanHtml, extractTitle, stripTags } from '../../src/tools/html-text';
import { DEFAULT_WEB_POLICY } from '../../src/tools/web-guard';

describe('cleanHtml', () => {
  it.each([
    [
      'tags',
      '<h1>One</h1><p class="x">two\n  <b>three</b></p>',
      'One two three',
    ],
    [
      'scripts and styles',
      'a<script src="x">if (1 < 2) "<b>"</script>b<STYLE>p > a {}</Style >c',
      'a b c',
    ],
    ['a script that is not closed', 'a<script>let b = "<p>c</p>"', 'a'],
    ['an element whose name starts like one', '<scripture>a</scripture>', 'a'],
    ['a < without a tag', 'a <> b 1 < 2', 'a <> b 1 < 2'],
    ['no tags', ' a  b ', 'a b'],
    ['nothing', '', ''],
  ])('reads a page with %s', (_name, html, text) => {
    expect(cleanHtml(html)).toBe(text);
  });
});

describe('stripTags', () => {
  it('leaves nothing in the place of a tag', () => {
    expect(stripTags(' type<b>script</b> ')).toBe('typescript');
  });
});

describe('extractTitle', () => {
  it.each([
    ['a plain one', '<title> A page </title>', 'A page'],
    ['attributes and lines', '<TITLE lang="en">A\n page</TITLE>', 'A page'],
    ['none', '<p>a</p>', ''],
    ['one that is not closed', '<title>a', ''],
    ['a tag that is not closed', '<title ', ''],
  ])('reads %s', (_name, html, title) => {
    expect(extractTitle(html)).toBe(title);
  });
});

/**
 * The largest page that is let in, filled with one text. A pattern that
 * looks through the rest of the page at each one takes minutes to hours.
 */
describe('a page made to take long', () => {
  const fill = (text: string) =>
    text.repeat(Math.floor(DEFAULT_WEB_POLICY.max_bytes / text.length));
  const LIMIT_MS = 5_000;

  const timed = (run: () => unknown): number => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };

  it.each([
    '<',
    '<>',
    '<a',
    '<a>',
    '<script>',
    '<script></script>',
    '<style>',
    '</script',
    '<title>',
    '<title',
    ' ',
  ])('is cleaned in time when full of "%s"', text => {
    const page = fill(text);
    expect(
      timed(() => {
        cleanHtml(page);
        stripTags(page);
        extractTitle(page);
      })
    ).toBeLessThan(LIMIT_MS);
  });
});
