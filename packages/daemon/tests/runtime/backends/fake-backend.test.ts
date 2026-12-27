import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import { BackendService } from '../../../src/runtime/backends/backend-service';
import {
  FakePrompt,
  loadFakeScript,
  parseFakeScript,
  ScriptPlayer,
} from '../../../src/runtime/backends/fake/script';

const prompt = (fields: Partial<FakePrompt> = {}): FakePrompt => ({
  system: 'You are Ada.',
  last: 'hello',
  afterTool: undefined,
  all: 'You are Ada.\nTask T3 then T7\nhello',
  ...fields,
});

const player = (rules: unknown[]) =>
  new ScriptPlayer(parseFakeScript({ rules }));

describe('fake backend scripts', () => {
  it('answers with the first rule that fits, else the default', () => {
    const script = player([
      { agent: 'Bob', reply: { text: 'for Bob' } },
      { name: 'greet', match: 'hel+o', reply: { text: 'hi' } },
      { reply: { text: 'later' } },
    ]);
    expect(script.answer(prompt())).toMatchObject({
      rule: 'greet',
      reply: { text: 'hi' },
    });
    expect(script.answer(prompt({ last: 'bye' })).reply.text).toBe('later');
    expect(script.answer(prompt({ afterTool: 'x' }))).toMatchObject({
      rule: undefined,
      reply: { text: 'Done.' },
    });
  });

  it('counts turns per agent and limits how often a rule answers', () => {
    const script = player([
      { agent: 'Ada', turn: 2, reply: { text: 'second' } },
      { times: 1, reply: { text: 'once' } },
    ]);
    expect(script.answer(prompt()).reply.text).toBe('once');
    expect(script.answer(prompt({ system: 'Bob' })).reply.text).toBe('Done.');
    expect(script.answer(prompt())).toMatchObject({
      turn: 2,
      reply: { text: 'second' },
    });
  });

  it("counts an agent's turns by its pattern, though its prompt changes", () => {
    const script = player([
      { agent: 'Alice', turn: 3, reply: { text: 'third' } },
    ]);
    const as = (system: string) => script.answer(prompt({ system })).reply.text;
    expect(as('Alice, at 10:00')).toBe('Done.');
    expect(as('Bob')).toBe('Done.');
    expect(as('Alice, at 10:01')).toBe('Done.');
    expect(as('Alice, at 10:02')).toBe('third');
  });

  it('fills the reply with what it captured', () => {
    const script = player([
      {
        capture: { task: 'T(\\d+)' },
        reply: {
          tools: [{ name: 'task_start', args: { task_id: 'T${task}' } }],
        },
      },
      { capture: { missing: 'nothing' }, reply: { text: 'no' } },
    ]);
    expect(script.answer(prompt()).reply.tools?.[0]?.args).toEqual({
      task_id: 'T7',
    });
    expect(script.answer(prompt({ all: '' })).rule).toBeUndefined();
  });

  it('refuses a script it can not use, without quoting the file', () => {
    expect(() => parseFakeScript({ rules: [{ match: '(' }] })).toThrow(
      'not a regular expression'
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-fake-'));
    const file = path.join(dir, 'script.yaml');
    fs.writeFileSync(file, 'secret: [unclosed');
    let message = '';
    try {
      loadFakeScript(file);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(file);
    expect(message).not.toContain('secret');
    fs.rmSync(dir, { recursive: true });
  });

  it('is a backend with one model, which needs a script', async () => {
    const service = new BackendService(
      new BackendsStore({
        backends: { empty: { type: 'fake', timeout: 1000 } },
      })
    );
    expect(() => service.getModel('empty', 'fake')).toThrow('needs a script');
    expect((await service.test('empty')).ok).toBe(false);
  });
});
