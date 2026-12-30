/**
 * The tools of the project manager role (ADR-016). The role grants them; no
 * other position can have them.
 */

import { z } from 'zod';
import { createTool } from '@mastra/core/tools';
import type {
  Address,
  MessageIntent,
} from '@svanschooten/ai-office-core/message';
import type {
  MessageRenderer,
  MessageTemplateSet,
} from '@svanschooten/ai-office-core/message-templates';
import { fieldsSchema, textFields } from './message-fields';
import type {
  ManagerRef,
  ProjectOversight,
} from '@svanschooten/ai-office-core/services';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';

export interface ManagerToolsContext {
  config: {
    id: string;
    name: string;
    current_project?: string | undefined;
    lead?: boolean | undefined;
  };
  post(fields: {
    to: Address;
    intent: MessageIntent;
    subject: string;
    markdown: string;
    metadata?: Record<string, unknown> | undefined;
  }): Promise<string>;
  oversight(): ProjectOversight | undefined;
  templates: MessageRenderer;
  /** The position's own message templates. */
  own?: MessageTemplateSet | undefined;
}

export function createManagerTools(ctx: ManagerToolsContext) {
  const manager = (): ManagerRef => {
    const projectId = ctx.config.current_project;
    if (projectId === undefined) {
      throw new AIOfficeError('This worker manages no project');
    }
    return { workerId: ctx.config.id, name: ctx.config.name, projectId };
  };
  const oversight = (): ProjectOversight => {
    const service = ctx.oversight();
    if (service === undefined) {
      throw new AIOfficeError('The office can not do this here');
    }
    return service;
  };
  const sent = z.object({ message: z.string() });
  const message = (
    name: 'status_report' | 'escalation',
    fields: Record<string, string>
  ) =>
    ctx.templates.render(
      name,
      {
        ...fields,
        name: ctx.config.name,
        projectId: ctx.config.current_project,
      },
      ctx.own
    );

  return {
    report_status: () =>
      createTool({
        id: 'report_status',
        description:
          'Report the state of your work at a milestone or on a blocker. The lead project manager reports to the CEO; other project managers to the lead.',
        inputSchema: fieldsSchema(
          ctx.templates.fields('status_report', ctx.own),
          {
            status: 'The state in one or two lines',
            done: 'What is finished',
            next: 'What happens next',
            blockers: 'What blocks progress, if anything',
            risks: 'What may go wrong, if anything',
          },
          { nonEmpty: ['status'] }
        ),
        outputSchema: sent,
        execute: async input => {
          const { projectId } = manager();
          const fields = textFields(input);
          await ctx.post({
            to: ctx.config.lead === false ? `pm:${projectId}` : 'ceo',
            intent: 'inform',
            subject: 'Status report',
            markdown: message('status_report', fields),
            metadata: { template: 'status_report', fields, report: true },
          });
          return { message: 'Report sent' };
        },
      }),

    escalate: () =>
      createTool({
        id: 'escalate',
        description:
          'Put a decision only the user can make in their inbox: unclear requirements, scope changes, trade-offs. Combine related questions and never ask the same one twice. The answer arrives in a later turn.',
        inputSchema: fieldsSchema(
          ctx.templates.fields('escalation', ctx.own),
          {
            title: 'The decision in a few words',
            details: 'Context, the options and your advice, in markdown',
          },
          { nonEmpty: ['title', 'details'] }
        ),
        outputSchema: sent,
        execute: async input => {
          manager();
          const fields = textFields(input);
          const title = fields['title'] ?? '';
          const common = {
            markdown: message('escalation', fields),
            metadata: { template: 'escalation', fields },
          };
          await ctx.post({
            ...common,
            intent: 'escalation',
            to: 'user',
            subject: `Escalation: ${title}`,
          });
          // The CEO is kept informed; the user answers
          await ctx.post({
            ...common,
            metadata: { ...common.metadata, copy: true },
            intent: 'inform',
            to: 'ceo',
            subject: `Escalation (copy): ${title}`,
          });
          return { message: 'The user has your escalation' };
        },
      }),

    request_staff: () =>
      createTool({
        id: 'request_staff',
        description:
          'Ask for more or different staff. The CEO proposes it to the user; you hear the answer in a later turn.',
        inputSchema: z.object({
          position: z.string().describe('The position template to hire from'),
          count: z.number().int().min(1).default(1),
          reason: z.string().min(1).describe('Why the team needs them'),
        }),
        outputSchema: sent,
        execute: async ({ position, count, reason }) => {
          const id = await oversight().requestStaff(manager(), {
            positionId: position,
            count: count ?? 1,
            reason,
          });
          return { message: `Proposed to the user as ${id}` };
        },
      }),

    project_complete: () =>
      createTool({
        id: 'project_complete',
        description:
          'Declare the project complete (lead project manager only), when every deliverable matches the project description. This ends the project.',
        inputSchema: z.object({
          summary: z
            .string()
            .min(1)
            .describe('What was delivered, for the user, in markdown'),
        }),
        outputSchema: sent,
        execute: async (
          { summary },
          context?: { abortSignal?: AbortSignal | undefined }
        ) => {
          const waits = await oversight().completeProject(
            manager(),
            summary,
            context?.abortSignal
          );
          return { message: waits ?? 'The project is complete' };
        },
      }),
  };
}
