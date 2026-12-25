/**
 * The skill for coding assistants, with the token its document suggests: all
 * it says to look at can be read, and nothing that is the user's to decide
 * goes through.
 */
import * as path from 'path';
import { inlineCommands, shellCommands, words } from '../docs/commands';
import { TestOffice } from './harness';

const SKILL = path.resolve(__dirname, '../../skills/ai-office/SKILL.md');
/** Not allowed, in the CLI's exit codes. */
const NOT_ALLOWED = 4;

/** Those that only look; the rest changes something or runs on. */
const LOOKS =
  /^ai-office (inbox( show <id>)?|board show|project (status|show|team|plan|questions|list)|task (list|show <id>)|message list|context list)( --json)?$/;

describe('the skill for assistants', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['user-question.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('works with a token that may not approve', async () => {
    const { token } = await office.cli<{ token: string }>(
      'token',
      'create',
      '--name',
      'assistant',
      '--scopes',
      'read,interact'
    );
    const { id, root } = await office.createProject();
    const assistant = (...args: string[]) =>
      office.runCli(args, root, { AI_OFFICE_TOKEN: token });
    const read = async (...args: string[]) => {
      const { code, out, err } = await assistant(...args);
      expect(code, `${args.join(' ')}\n${err}`).toBe(0);
      return JSON.parse(out);
    };
    // `--yes` is given with each: it doesn't make up for the scope
    const refused = async (...args: string[]) =>
      expect((await assistant(...args)).code, args.join(' ')).toBe(NOT_ALLOWED);

    expect(await read('project', 'status')).toMatchObject({
      status: 'proposed',
      rootDirectory: root,
    });
    const team = await read('project', 'team');
    expect(JSON.stringify(team.slots)).toContain('writer');
    expect((await read('project', 'plan')).empty).toBe(true);
    await refused('approve', 'team');
    await refused('reject', 'team', '--reason', 'Smaller');
    await refused('project', 'budget', '--cost', '5');
    await read('project', 'answer', '1', 'Colleagues');
    expect((await read('project', 'questions')).questions[0].answer).toBe(
      'Colleagues'
    );

    await office.cli('approve', 'team', id);
    const question = await office.inboxItem('Which tone');
    await read('inbox', 'reply', question.id, 'Make it cheerful.');
    await office.status(id, 'awaiting_plan_approval');
    expect((await read('project', 'plan')).plan).toContain('cheerful');
    await refused('approve', 'plan');
    await refused('project', 'cancel');

    await office.cli('approve', 'plan', id);
    await office.completed(id);
    const [task] = await read('task', 'list');
    const [item] = await read('inbox');
    const commands = [...shellCommands(SKILL), ...inlineCommands(SKILL)];
    const looks = [...new Set(commands.filter(c => LOOKS.test(c)))];
    expect(looks.length).toBeGreaterThan(12);
    for (const command of looks) {
      const [noun = '', ...rest] = words(command.replace(' --json', '')).slice(
        1
      );
      const of = noun === 'inbox' ? item?.id : task.id;
      if (rest.includes('<id>') && of === undefined) continue;
      await read(noun, ...rest.map(w => w.replace('<id>', of)));
    }

    const another = office.projectRoot('Another');
    await refused('project', 'create', 'Another post', '--dir', another);
    expect(await read('project', 'list')).toHaveLength(1);
  });

  it('knows a daemon that is gone by its exit code', async () => {
    await office.stop();
    expect((await office.runCli(['project', 'list'])).code).toBe(2);
  });
});
