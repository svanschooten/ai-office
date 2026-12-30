/**
 * The roadmap and its tickets belong together, as do the list of decisions and
 * their files, and all their links lead somewhere.
 */
import * as fs from 'fs';
import * as path from 'path';

const ROADMAP = 'docs/roadmap.md';
const DECISIONS = 'DESIGN.md';
const markdown = (folder: string): string[] =>
  fs
    .readdirSync(folder)
    .filter(name => name.endsWith('.md'))
    .map(name => path.join(folder, name));
const read = (file: string): string => fs.readFileSync(file, 'utf8');

/** As GitHub names the headings of a file. */
const anchors = (file: string): string[] =>
  [...read(file).matchAll(/^#+ (.*)$/gm)].map(([, heading]) =>
    heading!
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-')
  );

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

it.each([
  ROADMAP,
  DECISIONS,
  'docs/threat-model.md',
  ...markdown('docs/tickets'),
  ...markdown('docs/archive'),
  ...markdown('docs/decisions'),
])('has only links that lead somewhere: %s', file => {
  const broken = [...read(file).matchAll(/\]\((?!\w+:)([^)\s]+)\)/g)]
    .map(([, link]) => link!)
    .filter(link => {
      const [to = '', anchor] = link.split('#');
      const target = to === '' ? file : path.join(path.dirname(file), to);
      if (!fs.existsSync(target)) return true;
      return anchor !== undefined && !anchors(target).includes(anchor);
    });
  expect(broken).toEqual([]);
});
