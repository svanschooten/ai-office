/** Work in a project whose folder is missing is refused, and makes none. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';
import { createOffice, OfficeApp } from '../../../src/composition';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  fakeBackend,
  planFirst,
} from '../../../../../tests/helpers/fake-backend';

const ANALYSIS = {
  formal_name: 'Site',
  details: 'A small site',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};

describe('a project whose folder is missing', { timeout: 30_000 }, () => {
  let base: string;
  let site: string;
  let backend: FakeBackend;
  let app: OfficeApp;
  let id: string;

  const status = () => app.office.getProject(id)?.status;
  const idle = () =>
    eventually(() => expect(app.ceo.getStatus().scheduler.running).toEqual([]));
  const away = () => fs.renameSync(site, `${site}-kept`);
  const back = () => fs.renameSync(`${site}-kept`, site);
  /** Refused with the way out, and no folder made. */
  const refused = async (what: Promise<unknown>) => {
    await expect(what).rejects.toThrow(
      `ai-office project move <folder> ${id}`
    );
    expect(fs.existsSync(site)).toBe(false);
  };

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-gone-'));
    site = path.join(base, 'site');
    fs.mkdirSync(site);
    officeFrom08(path.join(base, 'office'));
    const config = loadOfficeConfig({
      home: path.join(base, 'office'),
      env: {},
    });
    config.server.port = 0;
    backend = await fakeBackend();
    backend.reply = planFirst(request => {
      if (request.messages.includes('Available positions you can use')) {
        return { text: JSON.stringify(ANALYSIS) };
      }
      const latest = JSON.stringify(
        (JSON.parse(request.messages) as unknown[]).at(-1)
      );
      return latest.includes('Plan the project now')
        ? {
            text: '',
            tool: { name: 'submit_plan', arguments: { planSummary: 'plan' } },
          }
        : { text: 'noted' };
    });
    app = createOffice(config, {
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
      models: backend.models,
    });
    await app.start();
    ({ projectId: id } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: site,
    }));
    await eventually(() => expect(status()).toBe('proposed'));
    await idle();
  }, 30_000);

  afterEach(async () => {
    await app.stop().catch(() => undefined);
    await backend.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('is said when a team or a plan is approved, and on resuming', async () => {
    away();
    await refused(app.ceo.hiring.approveTeam(`team-${id}`));
    expect(status()).toBe('proposed');
    back();
    await app.ceo.hiring.approveTeam(`team-${id}`);
    await eventually(() => expect(status()).toBe('awaiting_plan_approval'));
    await idle();

    away();
    await refused(app.ceo.projects.approveProjectPlan(id));
    await refused(app.ceo.projects.rejectProjectPlan(id, 'shorter'));
    expect(status()).toBe('awaiting_plan_approval');

    await app.ceo.projects.pauseProject(id);
    await refused(app.ceo.projects.resumeProject(id));
    expect(status()).toBe('paused');
  });
});
