import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  MessageTemplates,
  checkMessageTemplate,
  parseMessageFile,
} from '../../src/config/message-templates';
import { parseTemplate } from '../../src/config/template-validation';
import { MESSAGE_KINDS, MessageName } from '../../src/message-templates';

const REPORT = {
  status: 'On track',
  done: 'A',
  next: 'B',
  blockers: '',
  risks: '',
};

describe('message templates', () => {
  let dir: string;
  let templates: MessageTemplates;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-messages-'));
    templates = new MessageTemplates(dir);
  });

  afterEach(async () => {
    await templates.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const write = (name: string, content: string) =>
    fs.writeFileSync(path.join(dir, `${name}.md`), content);

  it('ships a valid template for every message of the office', () => {
    for (const name of Object.keys(MESSAGE_KINDS) as MessageName[]) {
      expect(() => templates.fields(name), name).not.toThrow();
    }
  });

  it('gives a status report the same sections, filled or not', () => {
    const text = templates.render('status_report', REPORT);

    for (const section of ['Status', 'Done', 'Next', 'Blockers', 'Risks']) {
      expect(text).toContain(`## ${section}`);
    }
    expect(text).toContain('## Blockers\nNone');
  });

  it('has tests wait for what they test when the work is planned', () => {
    const text = templates.render('execution_kickoff', {
      projectId: 'p1',
      members: [],
    });

    expect(text).toMatch(/tests or reviews .* depends on the task that makes/);
  });

  it('lets a user, and then a position, override a message', () => {
    write('escalation', 'Please decide: {{title}}\n{{details}}');
    templates.refresh();
    const view = { title: 'T', details: 'D' };

    expect(templates.render('escalation', view)).toBe('Please decide: T\nD');
    expect(
      templates.render('escalation', view, {
        escalation: { template: '{{title}} / {{details}}' },
      })
    ).toBe('T / D');
    // Other messages stay as shipped
    expect(templates.render('status_report', REPORT)).toContain('## Risks');
  });

  it('tells a reviewer how to decide, with each hand-in', () => {
    const text = templates.render('task_submission', {
      taskId: 'T1',
      summary: 'Done.',
      definitionOfDone: 'It works.',
    });
    expect(text).toContain('Definition of done: It works.');
    expect(text).toContain('Read the files it delivered');
    expect(text).toMatch(/status 'ready' with a note, only for a gap/);
  });

  it('takes added fields from the frontmatter', () => {
    write(
      'task_submission',
      '---\nfields: [tests]\n---\n{{summary}}\nTested: {{tests}}'
    );
    templates.refresh();

    expect(templates.fields('task_submission')).toEqual(['summary', 'tests']);
  });

  it.each([
    ['a required field is not shown', '{{status}} {{done}}', /\{\{next\}\}/],
    [
      'an undeclared variable',
      '{{status}}{{done}}{{next}}{{blockers}}{{risks}}{{mood}}',
      /mood/,
    ],
    ['broken markup', '{{#status}}', /valid template/],
  ])('refuses a template when %s', (_name, template, error) => {
    expect(() => checkMessageTemplate('status_report', { template })).toThrow(
      error
    );
  });

  it('allows a template of the user’s own', () => {
    expect(
      parseMessageFile('handoff', '---\nfields: [what]\n---\n{{what}}')
    ).toEqual({ fields: ['what'], template: '{{what}}' });
  });

  it('checks the messages of a position template', () => {
    const position = (message: string) => `id: poet
name: Poet
system_prompt: Write careful verse about the work at hand, always rhyming.
messages:
  status_report:
    template: "${message}"
`;

    expect(() => parseTemplate(position('{{status}}'))).toThrow(/must show/);
    expect(
      parseTemplate(position('{{status}}{{done}}{{next}}{{blockers}}{{risks}}'))
        .config.messages
    ).toHaveProperty('status_report');
  });

  it('counts the changes to its templates', () => {
    const start = templates.revision;
    templates.refresh();
    expect(templates.revision).toBe(start);

    write('escalation', '# {{title}}\n\n{{details}}');
    templates.refresh();
    expect(templates.revision).toBe(start + 1);
    templates.refresh();
    expect(templates.revision).toBe(start + 1);

    fs.rmSync(path.join(dir, 'escalation.md'));
    templates.refresh();
    expect(templates.revision).toBe(start + 2);
  });

  it('reloads a changed template, keeping the last valid version', async () => {
    const errors: string[] = [];
    templates.onInvalid(i => errors.push(i.error));
    templates.watch();
    const render = () =>
      templates.render('project_completed', {
        projectName: 'P',
        summary: 's',
      });
    const soon = (check: () => void) => vi.waitFor(check, { timeout: 10_000 });

    write('project_completed', '{{projectName}} is finished');
    await soon(() => expect(render()).toBe('P is finished'));

    write('project_completed', '{{projectName}} {{nonsense}}');
    await soon(() => expect(errors).toHaveLength(1));
    expect(render()).toBe('P is finished');

    fs.rmSync(path.join(dir, 'project_completed.md'));
    // Removed: back to the shipped one
    await soon(() => expect(render()).toContain('has been completed'));
  });
  it('shows the version in use while a file of yours is invalid', () => {
    const good = '# Escalated\n{{title}}\n\n{{details}}\n';
    write('escalation', good);
    templates.refresh();
    write('escalation', 'Only {{title}}');
    templates.refresh();
    const detail = templates.detail('escalation')!;
    expect(detail.level).toBe('user');
    expect(detail.source).toBe(good);
    expect(templates.invalidTemplates()).toHaveLength(1);
  });

  it('forgets a broken file once it is removed', () => {
    write('escalation', 'Only {{title}}');
    templates.refresh();
    expect(templates.invalidTemplates()).toHaveLength(1);
    expect(templates.detail('escalation')!.level).toBe('builtin');
    expect(templates.hasOwnFile('escalation')).toBe(true);
    fs.rmSync(path.join(dir, 'escalation.md'));
    templates.refresh();
    expect(templates.invalidTemplates()).toEqual([]);
    expect(templates.hasOwnFile('escalation')).toBe(false);
  });
});
