/** Settings the office can't start with: it goes back, and says why. */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { TestOffice } from './harness';

describe('a restart', () => {
  let office: TestOffice;
  let file: string;
  let good: Record<string, unknown>;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['slow-writer.yaml', 'happy.yaml'],
    });
    file = path.join(office.home, 'config/config.yaml');
    good = yaml.parse(fs.readFileSync(file, 'utf8'));
    // Without one it would not even try another address
    await office.cli('token', 'create', '--name', 'x', '--scopes', 'read');
  });
  afterAll(() => office?.destroy());

  const save = (change: Record<string, unknown>) =>
    fs.writeFileSync(file, yaml.stringify({ ...good, ...change }));
  const open = async () =>
    (await office.cli<{ text: string }[]>('inbox', 'list')).filter(i =>
      i.text.includes('runs with the settings it had before')
    );

  it.each([
    // An address of another machine: refused by the system, once it listens
    ['server', { server: { host: '192.0.2.1', tls: 'self-signed' } }],
    ['server', { server: { tls: { cert: 'no.pem', key: 'no.key' } } }],
    ['names_file', { names_file: 'gone.txt' }],
    ['data_directory', { data_directory: '~/.ai-office/office.db/data' }],
    ['log_directory', { log_directory: '~/.ai-office/office.db/logs' }],
  ])('goes back when it cannot start with a new %s', async (key, change) => {
    save(change);
    const { code, err } = await office.runCli(['office', 'restart', '--now']);
    expect(code).toBe(1);
    expect(err).toContain(`what is saved for ${key}`);
    await office.cli('office', 'status');
    expect(await open()).toHaveLength(1);
    // What the user saved is still there to correct
    expect(yaml.parse(fs.readFileSync(file, 'utf8'))).toMatchObject(change);
  });

  it('loses no work when it goes back', async () => {
    const { id } = await office.startProject();
    await office.called('slow');
    office.setScenario('happy.yaml');
    save({ names_file: 'gone.txt' });
    const { code } = await office.runCli(['office', 'restart', '--now']);
    expect(code).toBe(1);
    await office.completed(id);
    expect(await office.cli('events', 'verify')).toMatchObject({ ok: true });
  });

  it('writes its log to a new folder, and closes the notice', async () => {
    save({ log_directory: '~/.ai-office/elsewhere' });
    await office.cli('office', 'restart', '--now');
    const [log] = fs.readdirSync(path.join(office.home, 'elsewhere'));
    expect(
      fs.readFileSync(path.join(office.home, 'elsewhere', log!), 'utf8')
    ).toContain('Daemon: Restarted');
    expect(await open()).toHaveLength(0);
  });

  it('starts with a file that does not load, and says so', async () => {
    await office.cli('office', 'stop');
    fs.writeFileSync(file, 'names_file: "private" oops\n');
    const started = await office.cli<{ warning: string }>('office', 'start');
    expect(started.warning).toContain('config.yaml');
    // The line may hold a secret, and the inbox shows this
    expect(started.warning).not.toContain('private');
    expect(await open()).toHaveLength(1);
    // Still in the folder it last logged to
    expect(
      fs.readFileSync(path.join(office.home, 'logs.json'), 'utf8')
    ).toContain('elsewhere');
  });
});
