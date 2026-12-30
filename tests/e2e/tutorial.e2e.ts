/**
 * The tutorial, run as written: each of its `ai-office` commands, in order,
 * against a scripted model.
 */
import * as fs from 'fs';
import * as path from 'path';
import { shellCommands, words } from '../docs/commands';
import { TestOffice } from './harness';

const commands = shellCommands(
  path.resolve(__dirname, '../../docs/tutorial.md')
)
  .map(line => line.trim())
  .filter(line => line.startsWith('ai-office '))
  // Needs a key of a hosted provider
  .filter(line => !line.startsWith('ai-office backend connect anthropic'));

describe('the tutorial', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['user-question.yaml', 'change.yaml', 'happy.yaml'],
    });
    await office.stop();
  });
  afterAll(() => office?.destroy());

  it('works as written', async () => {
    const folder = path.join(office.work, 'office-tutorial');
    fs.mkdirSync(folder);
    let project = '';
    let question = '';
    let worker = '';

    /** What the office does before the reader gets to a command. */
    const before: Record<string, () => Promise<unknown>> = {
      'project questions': () => office.event('project.analyzed'),
      'inbox show': async () => {
        question = (await office.inboxItem('Which tone')).id;
      },
      'approve plan': () => office.status(project, 'awaiting_plan_approval'),
      'worker show': async () => {
        worker = (await office.worker('writer')).name;
      },
      // The result, before the project is completed
      'checkpoint show': () => office.inboxItem('The final result'),
      'project status': () => office.status(project, 'completed'),
      // Once the team made the change that was asked for
      'project accept': () => office.status(project, 'completed'),
    };

    expect(commands.length).toBeGreaterThan(15);
    for (const command of commands) {
      const [noun = '', verb = ''] = words(command).slice(1);
      await before[`${noun} ${verb}`]?.();
      const args = words(command)
        .slice(1)
        .map(word =>
          word
            .replace('<id>', question)
            .replace('<name>', worker)
            .replace('<model>', 'larger-model')
        );
      // As the reader sees it, not as JSON
      const result = await office.asWritten(args, folder);
      expect(result.code, `${command}\n${result.err}${result.out}`).toBe(0);
      expect(result.out.trim(), command).not.toMatch(/^[[{]/);
      if (`${noun} ${verb}` === 'project create') {
        project = (await office.event('project.created')).projectId!;
      }
    }
    expect(fs.existsSync(path.join(folder, 'post.md'))).toBe(true);
  });
});
