/**
 * The tools of the project manager role (ADR-016). The role grants them; no
 * other position can have them.
 */

import { z } from 'zod';
import { createTool } from '@mastra/core/tools';
import type { Address, MessageIntent } from '../../core/message';
import type { StatusReport } from '../../core/events';
import type { ManagerRef, ProjectOversight } from '../../core/services';
import { AIOfficeError } from '../../core/errors';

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
}

const REPORT_FIELDS = [
  ['status', 'Status'],
  ['done', 'Done'],
  ['next', 'Next'],
  ['blockers', 'Blockers'],
  ['risks', 'Risks'],
] as const satisfies readonly (readonly [keyof StatusReport, string])[];

function reportMarkdown(report: StatusReport): string {
  return REPORT_FIELDS.map(
    ([field, title]) => `## ${title}\n${report[field].trim() || 'None'}`
  ).join('\n\n');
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

  return {
    report_status: () =>
      createTool({
        id: 'report_status',
        description:
          'Report the state of your work at a milestone or on a blocker. The lead project manager reports to the CEO; other project managers to the lead.',
        inputSchema: z.object({
          status: z.string().min(1).describe('The state in one or two lines'),
          done: z.string().describe('What is finished'),
          next: z.string().describe('What happens next'),
          blockers: z.string().describe('What blocks progress, if anything'),
          risks: z.string().describe('What may go wrong, if anything'),
        }),
        outputSchema: sent,
        execute: async report => {
          const { projectId } = manager();
          await ctx.post({
            to: ctx.config.lead === false ? `pm:${projectId}` : 'ceo',
            intent: 'inform',
            subject: 'Status report',
            markdown: reportMarkdown(report),
            metadata: { fields: report, report: true },
          });
          return { message: 'Report sent' };
        },
      }),

    escalate: () =>
      createTool({
        id: 'escalate',
        description:
          'Put a decision only the user can make in their inbox: unclear requirements, scope changes, trade-offs. Combine related questions and never ask the same one twice. The answer arrives in a later turn.',
        inputSchema: z.object({
          title: z.string().min(1).describe('The decision in a few words'),
          details: z
            .string()
            .min(1)
            .describe('Context, the options and your advice, in markdown'),
        }),
        outputSchema: sent,
        execute: async ({ title, details }) => {
          manager();
          const message = {
            intent: 'escalation' as const,
            markdown: details,
          };
          await ctx.post({
            ...message,
            to: 'user',
            subject: `Escalation: ${title}`,
          });
          // The CEO is kept informed; the user answers
          await ctx.post({
            ...message,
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
        execute: async ({ summary }) => {
          await oversight().completeProject(manager(), summary);
          return { message: 'The project is complete' };
        },
      }),
  };
}
