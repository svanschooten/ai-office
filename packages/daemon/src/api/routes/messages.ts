import { z } from 'zod';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import { newId } from '@svanschooten/ai-office-core/ids';
import {
  Address,
  OPEN_STATUSES,
  StoredMessage,
} from '@svanschooten/ai-office-core/message';
import { ValidationError } from '@svanschooten/ai-office-core/errors';
import { PageQuery, pageOf, paginate, seqCursor, toPage } from '../pagination';
import { Route, route } from '../route';
import {
  InboxItemResource,
  MessageResource,
  Success,
  ThreadResource,
} from '../schemas/resources';
import {
  IdParams,
  done,
  requireProject,
  hearUser,
  Files,
  withFiles,
  withNote,
} from './common';
import type { ApiDeps } from './deps';

const MessageFilter = PageQuery.extend({
  project: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  intent: z.string().optional(),
  /** One, or several with commas between them. */
  status: z.string().optional(),
  thread: z.string().optional(),
  template: z.string().optional(),
  /** Only the last this many, in the order sent; one page, no cursor. */
  last: z.coerce.number().int().min(1).max(500).optional(),
});

/** What the user may write to: everyone but themselves. */
export const Recipient = z
  .string()
  .regex(
    /^(ceo|(project|worker|position|pm):.+)$/,
    'must be ceo, project:<id>, worker:<id or name>, position:<position>@<project> or pm:<project>'
  );

const SendBody = z.strictObject({
  to: Recipient,
  subject: z.string().min(1).max(200),
  markdown: z.string().min(1),
  intent: z
    .enum(['inform', 'request', 'delegate', 'response'])
    .default('inform'),
  projectId: z.string().optional(),
  replyTo: z.string().optional(),
  priority: z.number().int().min(0).max(100).optional(),
  /** Uploaded photos and files, for a message about a project. */
  files: Files,
});

/** The conversations in `messages`, oldest first. */
function threadsOf(messages: readonly StoredMessage[]) {
  const open: readonly string[] = OPEN_STATUSES;
  const threads = new Map<string, StoredMessage[]>();
  for (const message of messages) {
    const thread = threads.get(message.threadId);
    if (thread === undefined) threads.set(message.threadId, [message]);
    else thread.push(message);
  }
  return Array.from(threads, ([threadId, thread]) => ({
    threadId,
    seq: thread[0]!.seq,
    subject: thread[0]!.subject,
    participants: Array.from(
      new Set(thread.flatMap(m => [m.from, m.to]))
    ).sort(),
    messages: thread.length,
    open: thread.filter(m => open.includes(m.status)).length,
    startedAt: thread[0]!.createdAt,
    lastAt: thread.at(-1)!.createdAt,
  }));
}

/**
 * The project a worker works on, by id or name; empty when no one worker is
 * meant (`worker:<position>` reaches that position in every project).
 */
async function projectOfWorker(deps: ApiDeps, target: string) {
  const workers = await deps.office.getDatabase().workers.listActive();
  const found =
    workers.find(w => w.id === target) ??
    workers.find(w => w.config.name.toLowerCase() === target.toLowerCase());
  return found?.currentProject ?? found?.config.current_project ?? '';
}

/**
 * The one project a message stays in: it must say which, and its recipient
 * and what it replies to must be of that one.
 */
export async function projectOfSend(
  deps: ApiDeps,
  body: {
    to: string;
    projectId?: string | undefined;
    replyTo?: string | undefined;
  }
) {
  const { projectId } = body;
  if (projectId === undefined) return undefined;
  const [kind, ...rest] = body.to.split(':');
  const target = rest.join(':');
  const involved: string[] = [];
  if (kind === 'worker') involved.push(await projectOfWorker(deps, target));
  else if (kind === 'position') involved.push(target.split('@')[1] ?? '');
  else if (kind !== 'ceo') involved.push(target);
  if (body.replyTo !== undefined) {
    const replied = await deps.messages.get(body.replyTo);
    involved.push(replied?.projectId ?? '');
  }
  return involved.every(p => p === projectId) ? projectId : undefined;
}

export function messageRoutes(deps: ApiDeps): Route[] {
  const { ceo } = deps;
  const tag = 'messages';

  const inboxItem = async (id: string) => {
    const item = (await ceo.inbox.listInbox()).find(i => i.id === id);
    if (item === undefined) throw new NotFoundError('Inbox item', id);
    return item;
  };

  const projectOfItem = async (id: string) =>
    (await ceo.inbox.listInbox()).find(i => i.id === id)?.projectId;

  return [
    route({
      method: 'get',
      path: '/messages',
      summary: 'Messages, oldest first',
      tag,
      access: 'read',
      forProjects: 'filtered',
      query: MessageFilter,
      response: pageOf(MessageResource),
      handler: async ({ query, principal }) => {
        const { cursor, limit, last, project, thread, ...filter } = query;
        const rows = await deps.messages.search(
          {
            ...filter,
            status: filter.status?.split(','),
            projectId: project,
            projectIds: principal.projects,
            threadId: thread,
          },
          seqCursor(cursor),
          last ?? limit + 1,
          { latest: last !== undefined }
        );
        if (last !== undefined) return { items: rows };
        return toPage(rows, limit, m => String(m.seq));
      },
    }),
    route({
      method: 'get',
      path: '/messages/board',
      summary: "A project's conversations",
      tag,
      access: 'read',
      forProjects: ({ query }) => query.project,
      query: PageQuery.extend({ project: z.string().min(1) }),
      response: pageOf(ThreadResource),
      handler: async ({ query }) => {
        requireProject(deps, query.project);
        const messages = await deps.messages.forProject(query.project);
        return paginate(threadsOf(messages), query, t =>
          String(t.seq).padStart(16, '0')
        );
      },
    }),
    route({
      method: 'get',
      path: '/messages/:id',
      summary: 'A message',
      tag,
      access: 'read',
      forProjects: async ({ params }) =>
        (await deps.messages.get(params.id))?.projectId,
      params: IdParams,
      response: MessageResource,
      handler: async ({ params }) => {
        const found = await deps.messages.get(params.id);
        if (found === undefined) throw new NotFoundError('Message', params.id);
        return found;
      },
    }),
    route({
      method: 'post',
      path: '/messages',
      summary: 'Send a message as the user',
      tag,
      access: 'interact',
      forProjects: ({ body }) => projectOfSend(deps, body),
      body: SendBody,
      status: 202,
      response: z.object({
        id: z.string(),
        /** Sent to several, each gets its own copy in this thread. */
        threadId: z.string(),
      }),
      handler: async ({ body: { files, ...body }, principal }) => {
        const project =
          body.projectId === undefined
            ? undefined
            : requireProject(deps, body.projectId);
        if (files !== undefined && files.length > 0 && project === undefined) {
          throw new ValidationError(
            'files',
            'go with a message about a project only'
          );
        }
        const bus = deps.messageBus;
        const id = newId();
        // What the user asks the CEO stays in the conversation it is part of.
        // Not for workers: their mail waits for what is open before it there
        const replied =
          body.to === 'ceo' && body.replyTo !== undefined
            ? await deps.messages.get(body.replyTo)
            : undefined;
        const threadId = replied?.threadId;
        await withFiles(deps, principal, files, async attach => {
          await bus.publish({
            ...body,
            markdown: (await withNote(body.markdown, attach, project!))!,
            // So that the CEO is shown the files of this message
            ...(attach === undefined ? {} : { metadata: { files } }),
            threadId,
            to: body.to as Address,
            id,
            from: 'user',
            createdAt: new Date().toISOString(),
          });
        });
        return { id, threadId: threadId ?? body.replyTo ?? id };
      },
    }),

    route({
      method: 'get',
      path: '/inbox',
      summary: 'Everything that waits for you',
      tag: 'inbox',
      access: 'read',
      forProjects: 'filtered',
      query: PageQuery,
      response: pageOf(InboxItemResource),
      handler: async ({ query, principal }) => {
        const { projects } = principal;
        const items = (await ceo.inbox.listInbox()).filter(
          i => projects === undefined || projects.includes(i.projectId ?? '')
        );
        return paginate(items, query, i => i.id);
      },
    }),
    route({
      method: 'get',
      path: '/inbox/:id',
      summary: 'An inbox item',
      tag: 'inbox',
      access: 'read',
      forProjects: ({ params }) => projectOfItem(params.id),
      params: IdParams,
      response: InboxItemResource,
      handler: ({ params }) => inboxItem(params.id),
    }),
    route({
      method: 'post',
      path: '/inbox/:id/respond',
      summary: 'Answer an inbox item',
      tag: 'inbox',
      access: 'interact',
      forProjects: ({ params }) => projectOfItem(params.id),
      params: IdParams,
      body: z.strictObject({ response: z.string().min(1), files: Files }),
      response: Success,
      handler: async ({ params, body, principal }) => {
        const projectId = await projectOfItem(params.id);
        await withFiles(deps, principal, body.files, async attach => {
          if (attach !== undefined && projectId === undefined) {
            throw new ValidationError(
              'files',
              'go with an answer about a project only'
            );
          }
          const project =
            attach === undefined ? undefined : requireProject(deps, projectId!);
          await ceo.inbox.respondToInbox(
            params.id,
            (await withNote(body.response, attach, project!))!
          );
        });
        await hearUser(deps, principal, projectId, body.response);
        return done;
      },
    }),
    route({
      method: 'post',
      path: '/inbox/:id/dismiss',
      summary: 'Dismiss an inbox item',
      tag: 'inbox',
      access: 'interact',
      forProjects: ({ params }) => projectOfItem(params.id),
      params: IdParams,
      response: Success,
      handler: async ({ params }) => {
        await ceo.inbox.dismissInboxItem(params.id);
        return done;
      },
    }),
  ];
}
