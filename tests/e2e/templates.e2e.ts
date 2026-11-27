import * as fs from 'fs';
import * as path from 'path';
import { TestOffice } from './harness';

describe('a hot-reloaded template', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({ scenario: ['happy.yaml'] });
  });
  afterAll(() => office?.destroy());

  it('is what a reloaded worker works from', async () => {
    const { id } = await office.createProject();
    await office.cli('approve', 'team', id);
    await office.status(id, 'awaiting_plan_approval');
    const writer = await office.worker('writer');

    const shipped = fs.readFileSync(
      path.resolve(__dirname, '../../positions/writer.yaml'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(office.home, 'positions', 'writer.yaml'),
      shipped.replace(
        'documentation specialist.',
        'documentation specialist. You love semicolons.'
      )
    );
    await office.event('position.updated', {
      positionId: 'writer',
      level: 'user',
    });
    await office.cli('worker', 'reload', writer.name);
    await office.event('worker.reloaded', { workerId: writer.id });
    await office.cli('approve', 'plan', id);
    await office.status(id, 'completed');

    const asWriter = office
      .calls()
      .filter(c => c.system.includes('content writer'));
    expect(asWriter).not.toHaveLength(0);
    for (const call of asWriter) {
      expect(call.system).toContain('You love semicolons.');
    }
  });
});
