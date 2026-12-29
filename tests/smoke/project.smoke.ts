/**
 * Small projects with a real model, from submission to completion, within a
 * budget and a time limit. Run by hand; see `docs/testing.md`.
 */
import * as fs from 'fs';
import * as path from 'path';
import { TestOffice } from '../e2e/harness';
import { list, positive, realModel } from '../e2e/real-model';
import { SMALL_PROJECT_CONFIG } from '@svanschooten/ai-office-cli/benchmark/small-projects';

/** One small project, and how to tell it was done. */
interface SmokeProject {
  key: string;
  name: string;
  description: string;
  /** How long each step may take, by default. */
  minutes: number;
  /** Files in the project folder before the team starts. */
  seed?: Record<string, string>;
  check(root: string): void;
}

/** The lines of a file that aren't blank or a heading. */
function lines(file: string): string[] {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && !line.startsWith('#'));
}

/** How many words a line has. */
const words = (line: string) => line.split(/\s+/).length;

const TYPOS = ['Teh', 'Pleese', 'tiem', 'befor'];
/** The words the typos stand for. */
const FIXES = ['The', 'Please', 'time', 'before'];

const PROJECTS: SmokeProject[] = [
  {
    // A writer
    key: 'haiku',
    name: 'Haiku',
    description:
      'Write three haiku about offices into haiku.md. One writer is enough; ask no questions.',
    minutes: 15,
    check: root => {
      // Three haiku: nine short lines of verse, whatever headings or titles
      // come with them, and no paragraph of prose
      const text = lines(path.join(root, 'haiku.md'));
      expect(
        text.filter(line => words(line) <= 10).length
      ).toBeGreaterThanOrEqual(9);
      expect(text.filter(line => words(line) > 15)).toEqual([]);
    },
  },
  {
    // A coder
    key: 'page',
    name: 'Office hours',
    description:
      'Make index.html: a web page titled "Office hours" with a table of the opening hours, Monday to Friday, 9:00 to 17:00. One coder is enough; ask no questions.',
    minutes: 15,
    check: root => {
      const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
      expect(page).toMatch(/<table/i);
      expect(page).toMatch(/Monday/);
      expect(page).toMatch(/Friday/);
    },
  },
  {
    // A proofreader, working from a file that is there
    key: 'proofread',
    name: 'Memo',
    description:
      'Correct the spelling mistakes in memo.txt and save the corrected memo as memo-fixed.md. One proofreader is enough; ask no questions.',
    minutes: 15,
    seed: {
      'memo.txt':
        'Teh office opens at nine. Pleese bring your badge and keep the kitchen tidy.\nMeetings start on tiem; the agenda is sent the day befor.\n',
    },
    check: root => {
      const memo = fs.readFileSync(path.join(root, 'memo-fixed.md'), 'utf8');
      for (const typo of TYPOS) {
        expect(memo).not.toMatch(new RegExp(`\\b${typo}\\b`, 'i'));
      }
      // Corrected, not left out
      for (const word of FIXES) {
        expect(memo).toMatch(new RegExp(`\\b${word}\\b`, 'i'));
      }
      expect(memo).toMatch(/badge/);
      expect(memo).toMatch(/kitchen/);
    },
  },
];

/** Which projects run: `AI_OFFICE_SMOKE_PROJECTS=haiku,page`, or all. */
const only = list(process.env.AI_OFFICE_SMOKE_PROJECTS);
const unknown = (only ?? []).filter(
  key => !PROJECTS.some(project => project.key === key)
);
if (unknown.length > 0) {
  throw new Error(
    `AI_OFFICE_SMOKE_PROJECTS: no project ${unknown.join(', ')} (${PROJECTS.map(p => p.key).join(', ')})`
  );
}
const TOKENS = String(positive('AI_OFFICE_SMOKE_TOKENS', 600_000));

describe('a small project with a real model', () => {
  let office: TestOffice | undefined;
  afterEach(async () => {
    await office?.destroy();
    office = undefined;
  });

  for (const project of PROJECTS) {
    const run = only === undefined || only.includes(project.key) ? it : it.skip;
    run(`${project.key}: runs to completion within its budget`, async () => {
      const model = realModel('AI_OFFICE_SMOKE');
      const minutes = positive('AI_OFFICE_SMOKE_MINUTES', project.minutes);
      const started = Date.now();
      let ok = false;
      office = await TestOffice.create({
        model,
        timeoutMs: minutes * 60_000,
        config: SMALL_PROJECT_CONFIG,
      });
      try {
        const { id, root } = await office.createProject(
          project.name,
          project.description,
          project.seed
        );
        await office.cli('approve', 'team', id, '--budget-tokens', TOKENS);
        await office.status(id, 'awaiting_plan_approval');
        await office.cli('approve', 'plan', id);
        await office.completed(id);

        project.check(root);
        expect(await office.cli('events', 'verify')).toMatchObject({
          ok: true,
        });
        ok = true;
      } finally {
        // One line per project, to compare runs by
        const usage = await office.cli('backend', 'usage').catch(() => null);
        process.stdout.write(
          `SMOKE-RESULT ${JSON.stringify({
            project: project.key,
            ok,
            seconds: Math.round((Date.now() - started) / 1000),
            model: model.model,
            models: model.models,
            usage,
          })}\n`
        );
      }
    });
  }
});
