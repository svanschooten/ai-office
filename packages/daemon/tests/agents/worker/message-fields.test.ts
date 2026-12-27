import { describe, it, expect } from 'vitest';
import {
  fieldsSchema,
  textFields,
} from '../../../src/agents/worker/message-fields';
import { createManagerTools } from '../../../src/agents/worker/manager-tools';
import { builtinMessageTemplates } from '@svanschooten/ai-office-core/config/message-templates';

describe('templated message tools', () => {
  it('asks for the known fields and offers added ones', () => {
    const schema = fieldsSchema(['title', 'cost'], { title: 'The title' });

    expect(schema.safeParse({ title: 't' }).success).toBe(true);
    expect(schema.safeParse({ cost: 'c' }).success).toBe(false);
    expect(textFields({ title: ' t ', n: 1 })).toEqual({ title: 't' });
  });

  it('refuses an empty title, details or status', () => {
    const tools = createManagerTools({
      config: { id: 'w', name: 'Lea', current_project: 'p1', lead: true },
      post: async () => 'id',
      oversight: () => undefined,
      templates: builtinMessageTemplates(),
    });
    const escalate = tools.escalate().inputSchema!;
    const report = tools.report_status().inputSchema!;

    expect(escalate.safeParse({ title: ' ', details: 'd' }).success).toBe(
      false
    );
    expect(escalate.safeParse({ title: 't', details: '' }).success).toBe(false);
    expect(escalate.safeParse({ title: 't', details: 'd' }).success).toBe(true);
    const fields = { done: '', next: '', blockers: '', risks: '' };
    expect(report.safeParse({ ...fields, status: '' }).success).toBe(false);
    expect(report.safeParse({ ...fields, status: 'ok' }).success).toBe(true);
  });

  it("sends a position's own report with its added field", async () => {
    const posted: any[] = [];
    const tools = createManagerTools({
      config: { id: 'w', name: 'Lea', current_project: 'p1', lead: true },
      post: async message => {
        posted.push(message);
        return 'id';
      },
      oversight: () => undefined,
      templates: builtinMessageTemplates(),
      own: {
        status_report: {
          fields: ['spend'],
          template:
            '{{name}}: {{status}} {{done}} {{next}} {{blockers}} {{risks}} for {{spend}}',
        },
      },
    });
    const fields = {
      status: 'ok',
      done: 'd',
      next: 'n',
      blockers: '',
      risks: '',
      spend: '5',
    };

    await tools.report_status().execute!(fields, {} as any);

    expect(posted[0]).toMatchObject({
      to: 'ceo',
      markdown: 'Lea: ok d n   for 5',
      metadata: { template: 'status_report', fields },
    });
  });
});
