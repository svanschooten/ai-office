/** Photos and files, sent with the CLI to an office and on to its models. */
import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { PLACE } from '../../packages/core/tests/attachment-images';
import { TestOffice } from './harness';

const DIR = '.ai-office/attachments';

describe('photos and files with what you type', () => {
  let office: TestOffice;
  let photo: string;
  let notes: string;

  beforeAll(async () => {
    office = await TestOffice.create({ scenario: ['job.yaml', 'happy.yaml'] });
    photo = path.join(office.work, 'photo.jpg');
    notes = path.join(office.work, 'wishes.txt');
    // Wider than a model takes, lying on its side, with a place in it
    await sharp({
      create: { width: 9000, height: 100, channels: 3, background: '#808000' },
    })
      .withExif({ IFD0: { Copyright: PLACE } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toFile(photo);
    fs.writeFileSync(notes, 'Use blue.\n');
  });
  afterAll(() => office?.destroy());

  const vision = (...models: string[]) =>
    office.cli('backend', 'vision', 'lmstudio', ...models);

  it('go to a worker as paths, clean, and are listed and deleted', async () => {
    const root = path.join(office.work, 'notes');
    fs.mkdirSync(root);
    const sent = await office.asWritten([
      ...['job', 'start', 'Summarize the notes', '--dir', root],
      ...['--attach', photo, '--attach', notes],
    ]);
    expect(sent.code, sent.err).toBe(0);
    // The fake model isn't said to see images
    expect(sent.err).toContain("can't see images, so doesn't see photo.jpg");

    // The office made a copy for models, and it is no file of yours
    expect(
      (await sharp(path.join(root, DIR, 'photo.small.jpg')).metadata()).height
    ).toBe(2000);
    const call = await office.called('job start');
    expect(JSON.stringify(call)).toContain(`${DIR}/photo.jpg`);
    expect(call.files).toBeUndefined();
    expect(fs.readFileSync(path.join(root, DIR, 'photo.jpg'))).not.toContain(
      PLACE
    );
    expect(fs.readFileSync(path.join(root, DIR, 'wishes.txt'), 'utf8')).toBe(
      'Use blue.\n'
    );

    // The worker is told about the files; you see what you typed, and their names
    expect(JSON.stringify(call)).toContain('Attached files, in the project');
    const [{ id }] = await office.cli<{ id: string }[]>('job', 'list');
    expect(await office.cli('project', 'show', id)).toMatchObject({
      description: 'Summarize the notes',
      attached: ['photo.jpg', 'wishes.txt'],
    });
    const shown = await office.asWritten(['project', 'show', id]);
    expect(shown.out).toContain('Files: photo.jpg, wishes.txt');
    expect(shown.out).not.toContain('Attached files');
    await office.inboxItem('Do the drafts count?');
    await office.cli(
      'job',
      'continue',
      id,
      'Leave out the drafts',
      '--attach',
      notes
    );
    await office.status(id, 'completed');
    const listed = await office.cli<{ id: string; path: string }[]>(
      'attachment',
      'list',
      id
    );
    expect(listed.map(f => f.path)).toEqual([
      `${DIR}/photo.jpg`,
      `${DIR}/wishes.txt`,
      `${DIR}/wishes-2.txt`,
    ]);
    await office.cli('attachment', 'delete', listed[1]!.id, id);
    expect(fs.existsSync(path.join(root, DIR, 'wishes.txt'))).toBe(false);
    await office.cli('project', 'delete', id);
    expect(fs.readdirSync(path.join(root, DIR))).toEqual(['.gitignore']);
  });

  it('shows the CEO the pictures, when its model sees them', async () => {
    await vision('*');
    const root = path.join(office.work, 'blog');
    fs.mkdirSync(root);
    await office.cli(
      ...['project', 'create', 'Write a short blog post', '--dir', root],
      ...['--attach', photo, '--attach', notes]
    );
    const call = await office.called('analysis');
    expect(call.files).toBe(1);
    expect(call.last).toMatch(
      /source="file" ref="wishes.txt">Use blue\.\n<\/external/
    );
  });

  it('refuses what is not a picture or text, and keeps nothing', async () => {
    const page = path.join(office.work, 'page.png');
    fs.writeFileSync(page, '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const root = path.join(office.work, 'refused');
    fs.mkdirSync(root);
    const sent = await office.asWritten([
      ...['job', 'start', 'Look', '--dir', root],
      ...['--attach', photo, '--attach', page],
    ]);
    expect(sent.code).not.toBe(0);
    expect(sent.err).toContain('page.png: ');
    expect(fs.existsSync(path.join(root, '.ai-office'))).toBe(false);
    expect(fs.readdirSync(path.join(office.home, 'uploads'))).toEqual([]);
  });
});
