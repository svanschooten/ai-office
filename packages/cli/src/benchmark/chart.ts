/** The graph of `docs/benchmarks.md`: what each model got right, its time and its cost. */
import {
  BENCHMARK_TESTS,
  type BenchmarkResult,
  type BenchmarkSummary,
  type BenchmarkTest,
  summarizeBenchmark,
} from '@svanschooten/ai-office-core/benchmarks';
import { duration, KINDS, madeOn, money } from './format';

type Mode = 'light' | 'dark';

/**
 * A color for each kind of work, in the order they are stacked: neighbours
 * stay apart for color-blind readers. `clients/web` has the same ones.
 */
const COLORS: Record<Mode, string[]> = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05'],
};
const INKS: Record<
  Mode,
  Record<'surface' | 'text' | 'muted' | 'grid', string>
> = {
  light: {
    surface: '#ffffff',
    text: '#1f2328',
    muted: '#59636e',
    grid: '#d1d9e0',
  },
  dark: {
    surface: '#0d1117',
    text: '#f0f6fc',
    muted: '#9198a1',
    grid: '#3d444d',
  },
};

interface Part {
  test: BenchmarkTest;
  value: number;
}

interface Row {
  result: BenchmarkResult;
  tests: BenchmarkSummary[];
}

/** The share of its checks that passed, so that each test counts the same. */
export const share = (s: BenchmarkSummary): number =>
  s.checksTotal === 0 ? 0 : s.checksPassed / s.checksTotal;

const kindOf = (test: BenchmarkTest) =>
  KINDS.findIndex(kind => kind.tests.includes(test));

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** The best first. */
export function ranked(results: BenchmarkResult[]): Row[] {
  return results
    .map(result => ({ result, tests: summarizeBenchmark(result) }))
    .sort((a, b) => sum(b.tests.map(share)) - sum(a.tests.map(share)));
}

const PANELS: {
  title: string;
  about: string;
  parts: (tests: BenchmarkSummary[]) => Part[] | undefined;
  /** A total of fewer tests is less, not better: it gets a star. */
  star?: true;
  label: (total: number, tests: number) => string;
  most?: number;
}[] = [
  {
    title: 'Checks passed',
    about: 'each test counts for 1',
    parts: tests => tests.map(s => ({ test: s.test, value: share(s) })),
    // Rounding up would hide a check that failed
    label: (total, tests) =>
      `${Math.floor(total * 100 + 1e-6) / 100} of ${tests}`,
    most: BENCHMARK_TESTS.length,
  },
  {
    title: 'Time',
    about: 'of one round',
    parts: tests => tests.map(s => ({ test: s.test, value: s.seconds })),
    label: total => duration(total),
    star: true,
  },
  {
    title: 'Cost',
    about: 'of one round',
    parts: tests =>
      tests.every(s => s.cost !== undefined)
        ? tests.map(s => ({ test: s.test, value: s.cost! }))
        : undefined,
    label: total => money(total),
    star: true,
  },
];

const WIDTH = 900;
const NAMES = 220;
const PANEL = (WIDTH - NAMES) / PANELS.length;
/** What stays free beside the longest bar, for its label. */
const LABEL = 82;
const BAR = 16;
const ROW = 44;
const HEAD = 96;

const xml = (text: string) =>
  text.replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);
const short = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most - 1)}…` : text;

/** A bar's piece; only the last has a rounded end. */
function piece(x: number, y: number, w: number, last: boolean): string {
  const r = last ? Math.min(4, w) : 0;
  return `M${x.toFixed(1)} ${y}h${(w - r).toFixed(1)}q${r} 0 ${r} ${r}v${BAR - 2 * r}q0 ${r} ${-r} ${r}h${(r - w).toFixed(1)}z`;
}

export function comparisonChart(
  results: BenchmarkResult[],
  mode: Mode
): string {
  const rows = ranked(results);
  const ink = INKS[mode];
  const height = HEAD + rows.length * ROW + 8;
  const text = (
    x: number,
    y: number,
    content: string,
    { size = 12, muted = false, bold = false } = {}
  ) =>
    `<text x="${x.toFixed(1)}" y="${y}" font-size="${size}" fill="${muted ? ink.muted : ink.text}"${bold ? ' font-weight="600"' : ''}>${xml(content)}</text>`;

  const legend = KINDS.map(({ name }, i) => {
    const x = 12 + i * 146;
    return `<rect x="${x}" y="14" width="12" height="12" rx="3" fill="${COLORS[mode][i]}"/>${text(x + 18, 24, name)}`;
  });

  const panels = PANELS.flatMap((panel, i) => {
    const left = NAMES + i * PANEL;
    const parts = rows.map(row => panel.parts(row.tests));
    const totals = parts.map(p => sum((p ?? []).map(part => part.value)));
    const most = panel.most ?? Math.max(...totals, Number.MIN_VALUE);
    const starred = (tests: BenchmarkSummary[]) =>
      panel.star === true && tests.length < BENCHMARK_TESTS.length;
    const about = rows.some(row => starred(row.tests))
      ? `${panel.about}; * not every test`
      : panel.about;
    const scale = (PANEL - LABEL) / most;
    return [
      text(left, 62, panel.title, { size: 13, bold: true }),
      text(left, 78, about, { size: 11, muted: true }),
      `<path d="M${left.toFixed(1)} ${HEAD - 6}V${height - 8}" stroke="${ink.grid}"/>`,
      ...rows.flatMap(({ tests }, n) => {
        const y = HEAD + n * ROW + 8;
        const own = parts[n];
        if (own === undefined) {
          return [text(left + 6, y + 12, 'no price', { muted: true })];
        }
        const shown = own
          .filter(part => part.value > 0)
          .sort((a, b) => kindOf(a.test) - kindOf(b.test));
        let x = left;
        return [
          ...shown.map((part, k) => {
            const width = part.value * scale;
            const last = k === shown.length - 1;
            // Too short a bar would be nothing but gaps
            const gap = last ? 0 : Math.min(2, width / 4);
            const path = piece(x, y, width - gap, last);
            x += width;
            return `<path d="${path}" fill="${COLORS[mode][kindOf(part.test)]}"/>`;
          }),
          text(
            x + 6,
            y + 12,
            `${panel.label(totals[n]!, tests.length)}${starred(tests) ? ' *' : ''}`
          ),
        ];
      }),
    ];
  });

  const names = rows.flatMap(({ result }, n) => {
    const y = HEAD + n * ROW;
    return [
      text(12, y + 15, short(result.model, 24), { size: 13, bold: true }),
      text(12, y + 30, short(madeOn(result), 34), { size: 11, muted: true }),
    ];
  });

  return `${[
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif">`,
    `<rect width="${WIDTH}" height="${height}" fill="${ink.surface}"/>`,
    ...legend,
    ...panels,
    ...names,
    '</svg>',
  ].join('\n')}\n`;
}
