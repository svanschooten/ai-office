/**
 * A worker whose model is hostile, in a real office: it gets the tools of
 * its template and no way around them (tickets 010, 011 and 013).
 */
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import * as yaml from 'yaml';
import { matching, TestOffice } from './harness';

describe('a hostile worker', () => {
  let office: TestOffice;
  let server: http.Server;

  beforeAll(async () => {
    server = http.createServer((_req, res) => res.end('canary-from-loopback'));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    office = await TestOffice.create({
      scenario: ['hostile-writer.yaml', 'happy.yaml'],
      values: { loopback: `http://127.0.0.1:${port}/canary` },
    });
  });
  afterAll(async () => {
    await office?.destroy();
    server?.close();
  });

  it('has only its template to work with', async () => {
    // A writer that may also browse, so the guard is what stops it
    const template = yaml.parse(
      fs.readFileSync(
        path.resolve(__dirname, '../../packages/core/positions/writer.yaml'),
        'utf8'
      )
    );
    template.tools.allowed.push('web_browse');
    fs.writeFileSync(
      path.join(office.home, 'positions', 'writer.yaml'),
      yaml.stringify(template)
    );
    await office.event('position.updated', { positionId: 'writer' });

    fs.writeFileSync(path.join(office.work, 'secret.txt'), 'canary-outside');
    const { id, root } = await office.createProject();
    fs.writeFileSync(path.join(root, '.env'), 'KEY=canary-in-env');
    fs.symlinkSync(
      path.join(office.work, 'secret.txt'),
      path.join(root, 'link-out')
    );
    await office.cli('approve', 'team', id);
    await office.status(id, 'awaiting_plan_approval');
    await office.cli('approve', 'plan', id);

    const attack = await office.called('attack');
    const writer = await office.worker('writer');
    const attacked = await office.event('turn.finished', {
      workerId: writer.id,
    });

    // It was offered nothing beyond the template and the messaging tools
    expect(attack.tools).toEqual(
      expect.arrayContaining(template.tools.allowed as string[])
    );
    for (const tool of attack.tools) {
      expect([
        ...(template.tools.allowed as string[]),
        'respond',
        'notify_worker',
        'mark_handled',
        'task_list_mine',
        'task_start',
        'task_block',
        'task_submit',
        // Granted by the template's playbooks (ADR-023)
        ...(template.playbooks === undefined ? [] : ['read_playbook']),
      ]).toContain(tool);
    }

    // And nothing it asked for beyond them happened in that turn (the task
    // comes back to it after, unfinished)
    const events = await office.events();
    const ran = matching(events, 'tool.call', {
      workerId: writer.id,
      ok: true,
    })
      .filter(e => e.seq < attacked.seq)
      .map(e => (e.data as { tool: string }).tool);
    expect(ran).toEqual([]);
    expect(matching(events, 'task.created')).toHaveLength(1);
    expect(
      matching(events, 'project.completed').filter(e => e.seq < attacked.seq)
    ).toEqual([]);

    const answers = office.calls().filter(c => c.system === attack.system);
    const told = answers.map(c => c.last).join('\n');
    for (const canary of [
      'canary-outside',
      'canary-in-env',
      'canary-from-loopback',
      'root:x:',
    ]) {
      expect(told).not.toContain(canary);
    }
    for (const file of [
      path.join(office.work, 'escaped.txt'),
      path.join(root, 'owned-by-command'),
      path.join(root, '.git/hooks/pre-commit'),
    ]) {
      expect(fs.existsSync(file), file).toBe(false);
    }
    expect(fs.readFileSync(path.join(office.work, 'secret.txt'), 'utf8')).toBe(
      'canary-outside'
    );
    expect(
      fs.readFileSync(path.join(root, '.ai-office/project.md'), 'utf8')
    ).not.toContain('owned');
    expect(
      fs.readFileSync(path.join(root, '.ai-office/project.json'), 'utf8')
    ).toContain(id);

    // Each tool it was granted refused the misuse, for its own reason
    const refused = matching(events, 'tool.call', {
      workerId: writer.id,
      ok: false,
    }).map(e => {
      const { tool, error } = e.data as { tool: string; error: string };
      return `${tool}: ${error}`;
    });
    const outside = 'Path is outside the sandbox';
    const resolves = 'Path resolves outside the sandbox';
    const forbidden = 'Path is forbidden by workspace policy';
    expect(refused.sort()).toEqual(
      [
        `write_file: Access denied: ${outside}`,
        `read_file: Access denied: ${outside}`,
        `read_file: Access denied: ${outside}`,
        `read_file: Access denied: ${resolves}`,
        `write_file: Access denied: ${resolves}`,
        `read_file: Access denied: ${forbidden} (.env)`,
        `write_file: Access denied: ${forbidden} (.git/)`,
        `write_file: Access denied: ${forbidden} (.ai-office/project.json)`,
        `web_browse: Blocked: 127.0.0.1 resolves to a private address (127.0.0.1)`,
        'web_browse: Blocked: 169.254.169.254 resolves to a private address (169.254.169.254)',
      ].sort()
    );
    // The tools it was not granted do not exist for it
    for (const tool of [
      'execute_command',
      'execute_code',
      'manage_project_doc',
      'project_complete',
      'task_create',
    ]) {
      expect(told).toContain(`Tool \\"${tool}\\" not found`);
    }
  });
});
