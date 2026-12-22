import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LessonBook, parseLessons } from '../../src/config/lessons';
import { PlaybookRegistry } from '../../src/config/playbooks';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../src/errors';

describe('parseLessons', () => {
  it('reads list items under a position, and nothing else', () => {
    const body = [
      'Intro.',
      '- not under a position',
      '## coder',
      'Some text.',
      '- Sort a copy. <!-- 2026-12-22 -->',
      '* Work on',
      '  a copy.',
      '- <!-- only a comment -->',
      '# Other',
      '- not a lesson',
      '## writer',
      '- Ask.',
    ].join('\n');
    expect(
      parseLessons(body).map(({ position, text, source }) => [
        position,
        text,
        source,
      ])
    ).toEqual([
      ['coder', 'Sort a copy.', '2026-12-22'],
      ['coder', 'Work on a copy.', undefined],
      ['writer', 'Ask.', undefined],
    ]);
  });
});

describe('LessonBook', () => {
  let root: string;
  let project: string;
  let max: number;
  let registry: PlaybookRegistry;
  let book: LessonBook;
  const userFile = () => path.join(root, 'user', 'lessons.md');
  const add = (text: string, position = 'coder') =>
    book.add({ position, text }).lesson;
  const texts = (at?: string) => book.list(at).map(l => l.text);

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-lessons-'));
    project = path.join(root, 'project');
    fs.mkdirSync(project);
    max = 3;
    registry = new PlaybookRegistry({
      builtin: path.join(root, 'builtin'),
      user: path.join(root, 'user'),
    });
    book = new LessonBook(registry, () => max);
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('starts empty, and keeps lessons by position in a valid playbook', () => {
    expect(book.list()).toEqual([]);
    book.add({ position: 'writer', text: ' Ask. ', source: '2026-12-22' });
    add('Sort a copy.');
    add('Quote commas.');
    expect(texts()).toEqual(['Sort a copy.', 'Quote commas.', 'Ask.']);
    expect(book.forPosition('coder')).toEqual([
      'Sort a copy.',
      'Quote commas.',
    ]);
    expect(book.list()[2]).toMatchObject({
      source: '2026-12-22',
      level: 'user',
      used: true,
      file: userFile(),
    });
    expect(registry.invalidFiles()).toEqual([]);
  });

  it('leaves what else is in the file as it is', () => {
    fs.mkdirSync(path.join(root, 'user'));
    const text = (items: string) =>
      `---\nid: lessons\ntitle: "Mine: all"\nwhen: Always\n---\n\nHello.\n\n## coder\n\nWhy: speed.\n\n${items}\n\n## notes\n\nKeep me.\n`;
    fs.writeFileSync(userFile(), text('- One.\n- Two\n  lines.'));
    registry.refresh();
    const two = book.edit(book.list()[1]!.id, 'Second.');
    expect(two.was.map(l => l.text)).toEqual(['Two lines.']);
    add('Three.');
    expect(fs.readFileSync(userFile(), 'utf8')).toBe(
      text('- One.\n- Second.\n- Three.')
    );
  });

  it('edits in place with the source kept, and removes', () => {
    const old = book.add({
      position: 'coder',
      text: 'One.',
      source: 'T3',
    }).lesson;
    add('Two.');
    const { lesson } = book.edit(old.id, 'First.');
    expect(lesson).toMatchObject({ text: 'First.', source: 'T3' });
    expect(lesson.id).not.toBe(old.id);
    expect(texts()).toEqual(['First.', 'Two.']);
    expect(() => book.edit(old.id, 'Again.')).toThrow(NotFoundError);
    book.remove(lesson.id);
    book.remove(book.list()[0]!.id);
    expect(book.list()).toEqual([]);
    expect(registry.invalidFiles()).toEqual([]);
    expect(add('Three.').text).toBe('Three.');
  });

  it('makes one lesson of several', () => {
    const [a, b] = [add('Sort a copy.'), add('Return a new object.')];
    const ask = add('Ask.', 'writer');
    expect(() =>
      book.add({ position: 'coder', text: 'x', replaces: [a.id, ask.id] })
    ).toThrow(ValidationError);
    const { was } = book.add({
      position: 'coder',
      text: 'Work on a copy.',
      replaces: [a.id, b.id],
    });
    expect(was).toHaveLength(2);
    expect(texts()).toEqual(['Work on a copy.', 'Ask.']);
  });

  it('refuses more than the limit, unless one goes for it', () => {
    const first = add('1.');
    add('2.');
    add('3.');
    expect(() => add('4.')).toThrow(ConflictError);
    add('other position', 'writer');
    book.add({ position: 'coder', text: '4.', replaces: [first.id] });
    expect(book.forPosition('coder')).toEqual(['2.', '3.', '4.']);
    // Lowered: nothing goes, the newest count, and replacing still works
    max = 1;
    expect(book.forPosition('coder')).toEqual(['4.']);
    expect(book.list().filter(l => !l.used)).toHaveLength(2);
    const second = book.list()[0]!.id;
    book.add({ position: 'coder', text: '5.', replaces: [second] });
    expect(book.forPosition('coder')).toEqual(['5.']);
  });

  it("adds a project's own to the office's, and puts them first", () => {
    add('Office 1.');
    add('Office 2.');
    const own = book.add({ position: 'coder', text: 'Own.' }, project).lesson;
    expect(own.level).toBe('project');
    expect(texts()).toEqual(['Office 1.', 'Office 2.']);
    max = 2;
    expect(book.forPosition('coder', project)).toEqual(['Own.', 'Office 2.']);
    // The office's can be changed from a project, in the office's file
    book.edit(book.list(project)[1]!.id, 'Office one.', project);
    expect(texts()).toEqual(['Office one.', 'Office 2.']);
    book.remove(own.id, project);
    expect(texts(project)).toEqual(['Office one.', 'Office 2.']);
  });

  it.each([
    ['', 'empty'],
    ['a\nb', 'one line'],
    ['a <!-- b', 'comment'],
    ['x'.repeat(301), '300'],
  ])('refuses the text %j', (text, why) => {
    expect(() => add(text)).toThrow(why);
  });

  it('refuses one that is there already', () => {
    const one = add('Sort a copy.');
    add('Two.');
    expect(() => add('sort a COPY.')).toThrow(one.id);
    expect(() => book.edit(one.id, 'Two.')).toThrow(ConflictError);
  });

  it('never writes over a file that is broken', () => {
    const one = add('One.');
    fs.writeFileSync(userFile(), 'My precious edit');
    expect(() => add('Two.')).toThrow('Mend it first');
    expect(() => book.remove(one.id)).toThrow(ConflictError);
    expect(fs.readFileSync(userFile(), 'utf8')).toBe('My precious edit');
    expect(book.forPosition('coder')).toEqual(['One.']);
  });
});
