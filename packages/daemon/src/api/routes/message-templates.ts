import { z } from 'zod';
import { parseMessageFile } from '@ai-office/core/config/message-templates';
import { NotFoundError, ValidationError } from '@ai-office/core/errors';
import { Route, route, Versioned } from '../route';
import {
  InvalidMessageTemplateResource,
  MessageTemplateDetailResource,
  MessageTemplateResource,
} from '../schemas/resources';
import { IdParams } from './common';
import type { ApiDeps } from './deps';

export function messageTemplateRoutes(deps: ApiDeps): Route[] {
  const tag = 'message-templates';
  const templates = () => deps.messageTemplates;

  const find = (id: string) => {
    const found = templates().detail(id);
    if (found === undefined) throw new NotFoundError('Message template', id);
    return found;
  };

  const changed = (id: string, action: 'update' | 'remove') =>
    deps.events.emit({
      type: 'config.updated',
      actor: 'api',
      data: { file: `templates/messages/${id}.md`, key: id, action },
    });

  const template: Versioned<z.output<typeof IdParams>> = {
    schema: MessageTemplateDetailResource,
    key: ({ id }) => `message-template:${id}`,
    load: ({ id }) => templates().detail(id),
  };

  return [
    route({
      method: 'get',
      path: '/message-templates',
      summary: 'The templates of the messages the office sends',
      tag,
      access: 'admin',
      response: z.object({
        items: z.array(MessageTemplateResource),
        invalid: z.array(InvalidMessageTemplateResource),
      }),
      handler: () => ({
        items: templates().list(),
        invalid: templates()
          .invalidTemplates()
          .map(({ file, error }) => ({ file, error })),
      }),
    }),
    route({
      method: 'get',
      path: '/message-templates/:id',
      summary: 'A message template, with its source and the shipped one',
      tag,
      access: 'admin',
      params: IdParams,
      response: MessageTemplateDetailResource,
      version: template,
      handler: ({ params }) => find(params.id),
    }),
    route({
      method: 'put',
      path: '/message-templates/:id',
      summary:
        'Save your own version of a message template, used from the next message on',
      tag,
      access: 'admin',
      params: IdParams,
      body: z.strictObject({
        source: z
          .string()
          .max(100_000)
          .refine(v => v.trim() !== '', 'must be the template as text'),
      }),
      response: MessageTemplateDetailResource,
      version: template,
      handler: async ({ params, body }) => {
        find(params.id);
        try {
          parseMessageFile(params.id, body.source);
        } catch (error) {
          throw new ValidationError(
            'source',
            error instanceof Error ? error.message : String(error)
          );
        }
        templates().save(params.id, body.source);
        await changed(params.id, 'update');
        return find(params.id);
      },
    }),
    route({
      method: 'delete',
      path: '/message-templates/:id',
      summary: 'Remove your own version, so the shipped one is used again',
      tag,
      access: 'admin',
      params: IdParams,
      response: MessageTemplateDetailResource,
      version: template,
      handler: async ({ params }) => {
        // Also a file of yours that never loaded, being invalid
        if (templates().hasOwnFile(params.id)) {
          templates().reset(params.id);
          await changed(params.id, 'remove');
        }
        return find(params.id);
      },
    }),
  ];
}
