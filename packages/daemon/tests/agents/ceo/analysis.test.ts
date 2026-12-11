/**
 * The CEO's project analysis, against a fake model backend: what the
 * request offers the model, and that its answer is taken.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Scheduler } from '../../../src/runtime/scheduler';
import {
  createTestCEO,
  createTestOffice,
  positionsOf,
} from '../../../../../tests/helpers/office';
import { fakeBackend } from '../../../../../tests/helpers/fake-backend';

const ANALYSIS = {
  formal_name: 'Website',
  details: 'A website',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};

describe("the CEO's project analysis", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-analysis-'));
  const closers: Array<() => Promise<unknown>> = [];

  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
  });

  /** Analyse one project; `type` is the backend type the CEO sees. */
  const analyse = async (type: string) => {
    const backend = await fakeBackend();
    backend.reply = () => ({ text: JSON.stringify(ANALYSIS) });
    const office = createTestOffice();
    const ceo = createTestCEO(office, {
      scheduler: new Scheduler(),
      positions: positionsOf({
        id: 'coder',
        name: 'Coder',
        description: 'Writes code',
        tools: { allowed: ['read_file', 'write_file'] },
      } as never),
      models: (id, model) => ({ ...backend.models(id, model), type }),
    });
    closers.push(
      () => backend.close(),
      () => office.close(),
      () => ceo.stop()
    );
    await ceo.start();
    const { projectId } = await ceo.submitProject({
      description: 'A website',
      rootDirectory: root,
    });
    await ceo.waitForQueue();
    return { backend, project: ceo.getProject(projectId) };
  };

  // Offered a tool, a small model called it step after step and never
  // answered, until the project failed
  it.each(['openai-compatible', 'openai'])(
    'offers no tools, and takes the answer in one call (%s)',
    async type => {
      const { backend, project } = await analyse(type);

      expect(backend.requests).toHaveLength(1);
      expect(backend.requests[0]!.messages).toContain('A website');
      expect(backend.requests[0]!.tools).toEqual([]);
      // Taken: named from the answer, with a team proposed
      expect(project?.name).toBe('Website');
      expect(project?.status).toBe('proposed');
    }
  );
});
