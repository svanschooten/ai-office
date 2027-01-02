/**
 * Reviewing and adjusting a team proposal, through the API and the CLI, in a
 * whole office with a fake model backend.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { createOffice, OfficeApp } from '../../../src/composition';
import { OfficeDatabase } from '../../../src/store/office-database';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { ApiClient } from '@svanschooten/ai-office-cli/api/client';
import { approveTeam } from '@svanschooten/ai-office-cli/commands/approve-team';
import { buildCli } from '@svanschooten/ai-office-cli/program';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { officeHeaders } from '../../../../../tests/helpers/auth';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

const ANALYSIS = {
  formal_name: 'Site',
  details: 'A small site',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 2, reason: 'code' }],
  complexity_estimate: 'low',
};

const custom = (id: string, role = 'worker') => `id: ${id}
name: "${id}"
role: ${role}
system_prompt: |
  You are {{name}}, working in the {{style}} style on project {{project}}.
variables:
  - name: style
    default: plain
tools:
  allowed: [read_file, manage_project_doc, submit_plan]
`;

describe('team proposals', { timeout: 20_000 }, () => {
  let home: string;
  let backend: FakeBackend;
  let app: OfficeApp;
  let client: ApiClient;
  let url: string;
  let projectId: string;
  let root: string;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-proposal-'));
    fs.rmSync(home, { recursive: true });
    officeFrom08(home);
    const config = loadOfficeConfig({ home, env: {} });
    config.server.port = 0;
    // A lean manager of the user's own
    fs.writeFileSync(
      path.join(config.paths.positionsDir, 'pm-lean.yaml'),
      custom('pm-lean', 'project_manager')
    );
    config.positions.refresh();
    backend = await fakeBackend();
    backend.reply = request =>
      request.messages.includes('Available positions you can use')
        ? { text: JSON.stringify(ANALYSIS) }
        : { text: 'noted' };
    app = createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
      models: backend.models,
    });
    await app.start();
    const server = (app.api as any).server;
    if (!server.listening) {
      await new Promise(r => server.once('listening', r));
    }
    const { port } = server.address();
    url = `http://127.0.0.1:${port}`;
    client = new ApiClient({
      port,
      credentialsFile: path.join(home, 'credentials'),
    });
    // Beside the office's home: a project may not be inside it
    root = `${home}-site`;
    fs.mkdirSync(root);
    ({ projectId } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: root,
    }));
    await eventually(() =>
      expect(app.office.getProject(projectId)?.status).toBe('proposed')
    );
  });

  afterEach(async () => {
    await app.stop();
    await backend.close();
    for (const dir of [home, root]) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  const patch = (operations: unknown[]) =>
    fetch(`${url}/api/v1/projects/${projectId}/team-proposal`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...officeHeaders(home) },
      body: JSON.stringify({ operations }),
    });
  const workers = () => Array.from(app.office.getActiveWorkers().values());
  const slotIds = async () =>
    (await client.getProjectsByIdTeamProposal(projectId)).slots.map(
      s => s.slot_id
    );

  it('proposes one slot per hire, managers first', async () => {
    const proposal = await client.getProjectsByIdTeamProposal(projectId);

    expect(proposal.project_managers).toBe(1);
    expect(proposal.slots.map(s => [s.slot_id, s.role])).toEqual([
      ['pm-1', 'project_manager'],
      ['coder-1', 'worker'],
      ['coder-2', 'worker'],
    ]);
    expect(proposal.slots[0]).toMatchObject({
      template_id: 'project-manager',
      template_version: expect.stringMatching(/^[0-9a-f]+$/),
      model: expect.any(String),
      backend: expect.any(String),
    });
  });

  it('applies the changes and hires accordingly', async () => {
    const response = await patch([
      { op: 'remove_slot', slot_id: 'coder-2' },
      { op: 'add_slot', template: custom('poet') },
      { op: 'set_variables', slot_id: 'poet-1', variables: { style: 'terse' } },
      { op: 'set_model', slot_id: 'coder-1', model: 'bigger' },
      { op: 'set_budget', budget: { tokens: 5000 } },
    ]);
    expect(response.status).toBe(200);
    expect(
      fs.existsSync(path.join(root, '.ai-office', 'positions', 'poet.yaml'))
    ).toBe(true);

    await client.postProjectsByIdTeamProposalApprove(projectId, {});

    expect(workers().map(w => w.getPosition().id)).toEqual([
      'project-manager',
      'coder',
      'poet',
    ]);
    const byPosition = (id: string) =>
      workers()
        .find(w => w.getPosition().id === id)!
        .getConfig();
    expect(byPosition('coder').model).toBe('bigger');
    expect(byPosition('poet').variables).toEqual({ style: 'terse' });
    expect(app.office.getProject(projectId)?.budget?.tokens).toBe(5000);
    const events = await app.office
      .getDatabase()
      .events.list({ types: ['team.overridden'] });
    expect(events.map(e => (e.data as any).operation)).toEqual([
      'remove_slot',
      'add_slot',
      'set_variables',
      'set_model',
      'set_budget',
    ]);
  });

  it.each([
    [
      'removing the last manager',
      [{ op: 'remove_slot', slot_id: 'pm-1' }],
      'last project manager',
    ],
    [
      'a worker template for a manager',
      [{ op: 'set_template', slot_id: 'pm-1', template_id: 'coder' }],
      'project_manager slot',
    ],
    [
      'an unknown template',
      [{ op: 'add_slot', template_id: 'nobody' }],
      'no template',
    ],
    [
      'an unknown variable',
      [{ op: 'set_variables', slot_id: 'coder-1', variables: { x: 'y' } }],
      'no variable x',
    ],
    [
      'a reserved variable',
      [{ op: 'set_variables', slot_id: 'pm-1', variables: { lead: '' } }],
      'no variable lead',
    ],
    [
      'an invalid custom template',
      [{ op: 'add_slot', template: 'id: x' }],
      'invalid',
    ],
    [
      'a custom template with the id of a shared one',
      [{ op: 'add_slot', template: custom('coder') }],
      'already a builtin template "coder"',
    ],
    [
      'an unknown backend',
      [{ op: 'set_model', slot_id: 'coder-1', backend: 'nope' }],
      'nope',
    ],
  ])('answers 422 to %s', async (_name, operations, message) => {
    // Models of this office are configured backends only
    (app.ceo as any).context.models = (backendId: string) => {
      if (backendId === 'nope') throw new Error('Unknown backend nope');
    };
    // The first operation would work; nothing of the batch may apply
    const response = await patch([
      { op: 'remove_slot', slot_id: 'coder-2' },
      ...operations,
    ]);

    expect(response.status).toBe(422);
    expect(
      ((await response.json()) as { error: { message: string } }).error.message
    ).toContain(message);
    expect(await slotIds()).toEqual(['pm-1', 'coder-1', 'coder-2']);
  });

  it('hires the template versions the proposal showed', async () => {
    const templates = (app.ceo as any).positions;
    await patch([
      { op: 'set_template', slot_id: 'pm-1', template_id: 'pm-lean' },
    ]);
    const reviewed = (await client.getProjectsByIdTeamProposal(projectId))
      .slots[0]!;
    // The user's lean manager changes after the proposal was reviewed
    fs.writeFileSync(
      path.join(templates.userDir, 'pm-lean.yaml'),
      custom('pm-lean', 'project_manager').replace('plain', 'changed')
    );
    templates.refresh();
    expect(templates.find('pm-lean').version).not.toBe(
      reviewed.template_version
    );

    await client.postProjectsByIdTeamProposalApprove(projectId, {});

    const manager = workers().find(w => w.getPosition().id === 'pm-lean')!;
    expect(manager.getConfig().template_version).toBe(
      reviewed.template_version
    );
    expect(manager.getPosition().variables?.[0]?.default).toBe('plain');
  });

  it('answers 400 to a malformed change', async () => {
    expect((await patch([{ op: 'explode' }])).status).toBe(400);
    expect((await patch([])).status).toBe(400);
  });

  it('refuses changes once the team is hired', async () => {
    await client.postProjectsByIdTeamProposalApprove(projectId, {});

    expect(
      (await patch([{ op: 'set_budget', budget: { tokens: 1 } }])).status
    ).toBe(409);
  });

  it('sends a rejected proposal back to the CEO with the reason', async () => {
    await client.postProjectsByIdTeamProposalReject(projectId, {
      reason: 'Hire a writer too',
    });

    await eventually(() =>
      expect(app.office.getProject(projectId)?.status).toBe('proposed')
    );
    expect(
      backend.requests.some(r => r.messages.includes('Hire a writer too'))
    ).toBe(true);
    expect(await slotIds()).toContain('pm-1');
  });

  it('approves with another manager template from the command line', async () => {
    const printed: string[] = [];
    const io = {
      print: (line: string) => printed.push(line),
      confirm: async () => true,
    };

    await approveTeam(
      client,
      projectId,
      { pmTemplate: 'pm-lean', pmCount: 2, set: [['coder-2', 'writer']] },
      io
    );

    const hired = workers().map(w => w.getPosition().id);
    expect(hired).toEqual(['pm-lean', 'pm-lean', 'coder', 'writer']);
    expect(printed.join('\n')).toContain('+ pm-1  pm-lean');
  });

  it('changes nothing when the user says no', async () => {
    const approved = await approveTeam(
      client,
      projectId,
      { pmTemplate: 'pm-lean' },
      { print: () => {}, confirm: async () => false }
    );

    expect(approved).toBe(false);
    expect(workers()).toEqual([]);
    expect(
      (await client.getProjectsByIdTeamProposal(projectId)).slots[0]
        ?.template_id
    ).toBe('project-manager');
  });

  it('reads the options of approve team', async () => {
    const { program, runner } = buildCli({
      env: { AI_OFFICE_HOME: home, AI_OFFICE_URL: url },
      cwd: root,
      io: { out: () => {}, err: () => {} },
    });

    await program.parseAsync(
      [
        'approve',
        'team',
        projectId,
        '--pm-template',
        'pm-lean',
        '--budget',
        '2',
        '--budget-tokens',
        '900',
        '--yes',
      ],
      { from: 'user' }
    );

    expect(runner.exitCode).toBe(0);
    expect(workers()[0]?.getPosition().id).toBe('pm-lean');
    expect(app.office.getProject(projectId)?.budget).toMatchObject({
      cost: 2,
      tokens: 900,
    });
  });
});
