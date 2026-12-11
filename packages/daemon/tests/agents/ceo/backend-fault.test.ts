import { eventually } from '../../../../../tests/helpers/eventually';
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Scheduler } from '../../../src/runtime/scheduler';
import { createTestCEO, createTestOffice } from '../../../../../tests/helpers/office';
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

    const { projectId } = await ceo.submitProject({
      description: 'A website',
      rootDirectory: root,
    });
    await eventually(() => expect(scheduler.faults.list()).toHaveLength(1));
    await ceo.waitForQueue();

    expect(ceo.getProject(projectId)?.status).toBe('analyzing');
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

  it('offers the analysis no tools, so it answers instead of calling one', async () => {
    const backend = await fakeBackend();
    backend.reply = () => ({
      text: JSON.stringify({
        formal_name: 'Website',
        details: 'A website',
        subprojects: [],
        team_composition: [],
        complexity_estimate: 'low',
      }),
    });
    const office = createTestOffice();
    const scheduler = new Scheduler();
    const ceo = createTestCEO(office, { scheduler, models: backend.models });
    closers.push(
      () => backend.close(),
      () => office.close(),
      () => ceo.stop()
    );
    await ceo.start();

    await ceo.submitProject({ description: 'A website', rootDirectory: root });
    await eventually(() => expect(backend.requests.length).toBeGreaterThan(0));
    await ceo.waitForQueue();

    expect(backend.requests[0]!.messages).toContain('A website');
    expect(backend.requests[0]!.tools).toEqual([]);
  });
});
