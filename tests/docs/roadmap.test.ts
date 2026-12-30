/**
 * The roadmap and its tickets belong together, as do the list of decisions and
 * their files. The links in all documents lead somewhere.
 */
import * as fs from 'fs';
import * as path from 'path';
import { documents } from '../../scripts/check-docs-size';

const ROADMAP = 'docs/roadmap.md';
const DECISIONS = 'DESIGN.md';
const OPERATIONS = 'docs/operations.md';
const ON_GITHUB = 'https://github.com/svanschooten/ai-office/blob/master/';
const markdown = (folder: string): string[] =>
  fs
    .readdirSync(folder)
    .filter(name => name.endsWith('.md'))
    .map(name => path.join(folder, name));
const read = (file: string): string => fs.readFileSync(file, 'utf8');

/** As GitHub names the headings of a file, and the anchors set by hand. */
const anchors = (file: string): string[] => [
  ...[...read(file).matchAll(/^#+ (.*)$/gm)].map(([, heading]) =>
    heading!
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-')
  ),
  ...[...read(file).matchAll(/<a id="([^"]+)">/g)].map(([, id]) => id!),
];

it('has one line for each ticket', () => {
  const linked = [
    ...read(ROADMAP).matchAll(/^- \[[ x]\] \[.+\]\((tickets\/.+\.md)\)$/gm),
  ].map(([, ticket]) => `docs/${ticket}`);
  expect(linked.sort()).toEqual(markdown('docs/tickets').sort());
});

it('has one line for each decision, with its number and its title', () => {
  const lines = [
    ...read(DECISIONS).matchAll(
      /^\| \[(\d{3})\]\((docs\/decisions\/.+?\.md)\) \| (.+?) \|/gm
    ),
  ].map(([, number, file, title]) => `${file} # ADR-${number}: ${title}`);
  expect(lines).toEqual(
    markdown('docs/decisions')
      .sort()
      .map(file => `${file} ${read(file).split('\n')[0]}`)
  );
});

it('names each guide in the guide for running the office', () => {
  const linked = [
    ...read(OPERATIONS).matchAll(/\]\((guides\/[^)#]+\.md)/g),
  ].map(([, guide]) => `docs/${guide}`);
  expect([...new Set(linked)].sort()).toEqual(markdown('docs/guides').sort());
});

it.each(documents('.'))('has only links that lead somewhere: %s', file => {
  // The packages' pages on npm need the full address of a file here
  const text = read(file).replaceAll(`](${ON_GITHUB}`, '](/');
  const broken = [...text.matchAll(/\]\((?!\w+:)([^)\s]+)\)/g)]
    .map(([, link]) => link!)
    .filter(link => {
      const [to = '', anchor] = link.split('#');
      const folder = to.startsWith('/') ? '.' : path.dirname(file);
      const target = to === '' ? file : path.join(folder, to);
      if (!fs.existsSync(target)) return true;
      return anchor !== undefined && !anchors(target).includes(anchor);
    });
  expect(broken).toEqual([]);
});
