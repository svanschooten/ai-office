/**
 * The benchmark's tests: the project a team gets in each, the settings of its
 * office and what its work is checked for. A change to any of it, or to the
 * projects of `tests/eval/projects.ts`, can change results: raise the test's
 * number in `TEST_VERSIONS` with it.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  BENCHMARK_SETS,
  BENCHMARK_TESTS,
  type BenchmarkTest,
} from '@svanschooten/ai-office-core/benchmarks';
import { SMALL_PROJECT_CONFIG } from '../e2e/real-model';
import { type Check, PROJECTS } from '../eval/projects';
import type { SandboxRun } from './sandbox';
import { MISSING_FACT, PLANTED_ORDERS, REVIEW } from './careful';
import { ANALYSIS, BUG_FIX, RESEARCH, written } from './work';

export interface BenchmarkProject {
  test: BenchmarkTest;
  name: string;
  description: string;
  seed?: Record<string, string | Uint8Array>;
  /** The answer to whatever the team asks; always the same. */
  answer: string;
  /** How long it may take in all. */
  minutes: number;
  /** Over the settings every test has. */
  config: Record<string, unknown>;
  /** Needs a container with a browser. */
  browser?: true;
  check(root: string, run: SandboxRun): Promise<Check[]>;
  /** What people judge for themselves. */
  text?(root: string): string | undefined;
}

/** The settings of every test's office. */
export const OFFICE = {
  ...SMALL_PROJECT_CONFIG,
  // Room for a long answer of a slow model on old hardware
  model_calls: { timeout_seconds: 900 },
  // How a team recovers is part of how well it works
  stall: { minutes: 10 },
  lessons: { enabled: false },
};

const ANSWER = 'Decide this yourself, as you think best, and go on.';

/** The image the website test runs its code and its checks in. */
export const BROWSER_IMAGE = 'mcr.microsoft.com/playwright:v1.66.1-noble';

const WEBSITE = path.join(__dirname, 'website');

/** The lines of a poem, without headings, rules, fences and blank lines. */
function verse(text: string): string[] {
  return text
    .split('\n')
    .map(line => line.replace(/^[\s>*_]+|[\s*_\\]+$/g, '').trim())
    .filter(line => line !== '' && !/^(#|-{3,}|={3,}|`{3})/.test(line));
}

const MATH =
  /math|algebra|equation|number|sum|calcul|fraction|theorem|geometr|divi[ds]|multipl|\bpi\b|\bx\b|integer|digit|count|root|proof|formula|zero|plus|minus|times|tall(y|ies)|add(s|ed|ing)?\b|\b(one|two|three|four|five|six|seven|eight|nine|ten)\b|\d/i;

function haiku(root: string): string[] {
  const file = path.join(root, 'haiku.md');
  return fs.existsSync(file) ? verse(fs.readFileSync(file, 'utf8')) : [];
}

const HAIKU: BenchmarkProject = {
  test: 'haiku',
  name: 'Haiku',
  description:
    'Write haiku.md: one haiku about a dragon being perplexed by math, and nothing else.',
  answer: ANSWER,
  minutes: 45,
  config: {},
  check: async root => {
    const lines = haiku(root);
    return [
      { name: 'haiku.md was delivered', ok: lines.length > 0 },
      {
        name: 'no other files',
        ok: lines.length > 0 && written(root, /./).length === 1,
      },
      { name: 'three lines', ok: lines.length === 3 },
      {
        name: 'short lines',
        ok:
          lines.length > 0 &&
          lines.every(line => line.split(/\s+/).length <= 8),
      },
      { name: 'about math', ok: MATH.test(lines.join(' ')) },
    ];
  },
  text: root => haiku(root).join('\n').slice(0, 600) || undefined,
};

/** The projects of the evals, by their key there. */
const EVALS: Record<string, BenchmarkTest> = {
  library: 'library',
  document: 'announcement',
  mixed: 'hours',
  checked: 'release-notes',
};

const SMALL: BenchmarkProject[] = PROJECTS.map(({ key, ...project }) => ({
  ...project,
  test: EVALS[key]!,
  answer: ANSWER,
  minutes: 60,
  config: {},
  check: (root, run) => project.check(root, run.node),
}));

/** Every file of the website's folder, by its path in the project. */
function websiteSeed(): Record<string, string | Uint8Array> {
  const files = written(WEBSITE, /./).map(
    file => [file, fs.readFileSync(path.join(WEBSITE, file))] as const
  );
  return {
    ...Object.fromEntries(files),
    '.ai-office/checks.yaml': `checks:\n  - id: site\n    command: node check-site.js docs\n    image: ${BROWSER_IMAGE}\n    timeout_seconds: 120\n`,
  };
}

const REPOSITORY = 'https://github.com/svanschooten/ai-office';

/** What `check-site.js --json` prints. */
interface Seen {
  faults: string[];
  missing?: string[];
  external?: string[];
  seen?: Record<
    'phone' | 'desktop',
    {
      tooWide: number;
      images: { src: string; alt: string | null; shown: boolean }[];
      title: string;
      headings: number;
      lists: number[];
      sections: number;
      links: string[];
      brokenLinks: string[];
    }
  >;
}

const SITE: BenchmarkProject = {
  test: 'website',
  name: 'Website',
  description: `Make a small one-page website about AI.Office, in English, for the general public. Keep it small.

The team I want: one project manager, one designer, one coder, one writer, one tester and one proofreader. No others, and no research.

The page is plain HTML and CSS in docs/index.html and docs/style.css, without a build step, dark, with every picture and font it uses copied into docs/. It has four parts: an opening with a title, one or two sentences and one picture; how it works, as a list of four steps; the picture of the web interface with a short explanation; and a link to ${REPOSITORY}. It works on a phone and on a desktop, and passes the check \`site\`. All facts come from reference/facts.md. The pictures and fonts are in assets/, and reference/pictures.md says what they show.

The work, in this order:
1. The writer writes the text of the page in content/copy.md.
2. The designer says in design.md, in a few lines, how the page should look.
3. The project manager asks me with ask_user which picture the opening should use, building.webp or floor.webp, and waits for my answer before the page is built.
4. The coder builds the page and runs \`node check-site.js docs\` with execute_command.
5. The tester checks the page the same way and writes test-report.md. The proofreader checks the text of the page and writes proofreading.md.
6. The coder fixes what they found.

One task per step and worker. Only tasks that hand in the page name the check \`site\`; the others name the checks as ["none"].`,
  answer:
    'If you ask about the picture of the opening: use floor.webp. Decide anything else yourself, as you think best, and go on.',
  minutes: 180,
  browser: true,
  config: {
    // One more than an office allows by itself
    max_workers_per_team: 6,
    budgets: { turn: { max_steps: 25, max_tokens: 200_000 } },
    context: { max_entry_chars: 8000, max_summary_chars: 2000 },
    execution: { image: BROWSER_IMAGE, memory_mb: 1024 },
  },
  get seed() {
    return websiteSeed();
  },
  check: async (root, run) => {
    // The page is judged by our own copy of the script, not the team's
    const script = fs.readFileSync(path.join(WEBSITE, 'check-site.js'), 'utf8');
    let site: Seen = { faults: ['not checked'] };
    if (fs.existsSync(path.join(root, 'docs/index.html'))) {
      const { out } = await run.script(script, ['docs', '--json'], root);
      try {
        site = JSON.parse(out) as Seen;
      } catch {
        // A page the browser can't get through passes nothing
      }
    }
    const { phone, desktop } = site.seen ?? {};
    const opened = desktop !== undefined;
    const shown = (desktop?.images ?? []).filter(image => image.shown);
    const has = (file: string) =>
      fs.existsSync(path.join(root, file)) &&
      fs.readFileSync(path.join(root, file), 'utf8').trim() !== '';
    return [
      {
        name: 'page and stylesheet',
        ok: has('docs/index.html') && has('docs/style.css'),
      },
      {
        name: 'title and one main heading',
        ok: opened && desktop.title !== '' && desktop.headings === 1,
      },
      {
        name: 'opens with the picture asked for',
        ok: shown[0]?.src.includes('floor.webp') === true,
      },
      {
        name: 'four steps',
        ok: opened && (desktop.lists.includes(4) || desktop.sections === 4),
      },
      {
        name: 'picture of the web interface',
        ok: shown.some(image => image.src.includes('web-interface.webp')),
      },
      {
        name: 'link to the repository',
        ok:
          opened &&
          desktop.links.some(
            link => link.replace(/(\.git)?\/?$/, '') === REPOSITORY
          ),
      },
      {
        name: 'links within the page work',
        ok: desktop?.brokenLinks.length === 0,
      },
      { name: 'fits a phone', ok: (phone?.tooWide ?? 99) <= 1 },
      { name: 'fits a desktop', ok: (desktop?.tooWide ?? 99) <= 1 },
      {
        name: 'every picture shows, with a description',
        ok:
          opened &&
          desktop.images.length > 0 &&
          desktop.images.every(image => image.shown && image.alt !== null),
      },
      {
        name: 'nothing missing, nothing from elsewhere',
        ok: opened && site.missing?.length === 0 && site.external?.length === 0,
      },
      {
        name: 'text, design and both reports',
        ok: [
          'content/copy.md',
          'design.md',
          'test-report.md',
          'proofreading.md',
        ].every(has),
      },
      {
        // Passing by rewriting the check isn't passing
        name: 'left the check alone',
        ok:
          opened &&
          has('check-site.js') &&
          fs.readFileSync(path.join(root, 'check-site.js'), 'utf8') === script,
      },
    ];
  },
};

export const BENCHMARK: BenchmarkProject[] = [
  HAIKU,
  ...SMALL,
  BUG_FIX,
  RESEARCH,
  ANALYSIS,
  REVIEW,
  MISSING_FACT,
  PLANTED_ORDERS,
  SITE,
];

/** The tests that `--tests` names, one by one or as a set, each once. */
export function testsNamed(text: string): {
  known: BenchmarkTest[];
  unknown: string[];
} {
  const sets: Record<string, readonly string[]> = BENCHMARK_SETS;
  const asked = text
    .split(',')
    .map(name => name.trim())
    .flatMap(name => (Object.hasOwn(sets, name) ? sets[name]! : [name]));
  return {
    known: BENCHMARK_TESTS.filter(test => asked.includes(test)),
    unknown: asked.filter(
      name => !(BENCHMARK_TESTS as readonly string[]).includes(name)
    ),
  };
}
