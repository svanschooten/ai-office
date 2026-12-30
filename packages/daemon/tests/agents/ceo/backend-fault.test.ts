import { eventually } from '../../../../../tests/helpers/eventually';
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BackendWaits } from '../../../src/runtime/backend-waits';
import { BackendAwayError } from '../../../src/runtime/model-errors';
import { Scheduler } from '../../../src/runtime/scheduler';
import {
  createTestCEO,
  createTestOffice,
} from '../../../../../tests/helpers/office';
import { fakeBackend } from '../../../../../tests/helpers/fake-backend';

describe('CEO and a failing backend', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-fault-'));
  const closers: Array<() => Promise<unknown>> = [];

  afterEach(async () => {
    for (const close of closers.splice(0).reverse()) await close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('puts an analysis aside until the backend works', async () => {
    const backend = await fakeBackend();
    backend.reply = () => ({ status: 401 });
    const office = createTestOffice();
    const scheduler = new Scheduler();
    const ceo = createTestCEO(office, { scheduler, models: backend.models });
    closers.push(
      () => backend.close(),
      () => office.close(),
      () => ceo.stop()
    );
    await ceo.start();

    const { projectId } = await ceo.projects.submitProject({
      description: 'A website',
      rootDirectory: root,
    });
    await eventually(() => expect(scheduler.faults.list()).toHaveLength(1));
    await ceo.waitForQueue();

    expect(ceo.projects.getProject(projectId)?.status).toBe('analyzing');
    expect(await ceo.getMessageQueue()).toHaveLength(1);
    expect(backend.requests).toHaveLength(1);

    backend.reply = () => ({
      text: JSON.stringify({
        formal_name: 'Website',
        details: 'A website',
        team_composition: [],
      }),
    });
    scheduler.resumeBackend('openai');
    await eventually(() => expect(backend.requests.length).toBeGreaterThan(1));
  });

  it('goes on with other work while a draft waits for a backend of its own', async () => {
    const backend = await fakeBackend();
    backend.reply = () => ({ status: 401 });
    let up = false;
    const waits = new BackendWaits({
      answers: async () => up,
      load: async () => undefined,
      save: async () => undefined,
      onWait: () => undefined,
      onBack: () => undefined,
      tell: async () => undefined,
      looksMs: [20],
    });
    const office = createTestOffice();
    const scheduler = new Scheduler({ waits });
    const ceo = createTestCEO(office, { scheduler, models: backend.models });
    closers.push(
      () => backend.close(),
      () => office.close(),
      () => waits.close(),
      () => ceo.stop()
    );
    await ceo.start();
    const failure = {
      kind: 'transient',
      reason: 'network',
      message: 'connect ECONNREFUSED',
      unreached: true,
    } as const;
    const draft = vi
      .spyOn((ceo as any).factDrafter, 'draft')
      .mockImplementation(async () => {
        if (up) return;
        await new Promise(resolve => setTimeout(resolve, 10));
        await waits.isAway('other', failure);
        throw new BackendAwayError(failure, 'other', 'small');
      });

    await (ceo as any).queueDraft('DRAFT_FACTS', 'p1');
    await eventually(() => expect(waits.has('other')).toBe(true));
    await ceo.projects.submitProject({
      description: 'A website',
      rootDirectory: root,
    });
    await eventually(() => expect(backend.requests).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(draft).toHaveBeenCalledTimes(1);

    backend.reply = () => ({ text: '{}' });
    scheduler.resumeBackend('openai');
    up = true;
    await eventually(() => expect(draft).toHaveBeenCalledTimes(2));
  });
});
