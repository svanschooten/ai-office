/**
 * What the office remembers of the user (ADR-034). It is for all projects, so
 * a token limited to some neither reads nor changes it.
 */
import { z } from 'zod';
import { MAX_FACTS } from '@svanschooten/ai-office-core/memory';
import { route, type Route } from '../route';
import {
  MemoryFactResource,
  MemoryProposalResource,
  Success,
} from '../schemas/resources';
import { done, IdParams } from './common';
import type { ApiDeps } from './deps';

const tag = 'Memory';

const Params = z.strictObject({
  id: z.string().regex(/^M\d+$/i, 'is not a fact'),
});
/** Longer than a fact may be, for the memory to say how long it is. */
const Body = z.strictObject({ text: z.string().min(1).max(10_000) });

export function memoryRoutes(deps: ApiDeps): Route[] {
  const { memory } = deps.ceo;
  return [
    route({
      method: 'get',
      path: '/memory',
      summary: 'The facts the office remembers of you, oldest first',
      tag,
      access: 'read',
      response: z.object({
        items: z.array(MemoryFactResource),
        /** The most there can be. */
        max: z.number(),
      }),
      handler: async () => ({ items: await memory.list(), max: MAX_FACTS }),
    }),
    route({
      method: 'post',
      path: '/memory',
      summary:
        'Have the office remember a fact; agents get it from their next turn on',
      tag,
      access: 'approve',
      body: Body,
      status: 201,
      response: MemoryFactResource,
      handler: ({ body }) => memory.add(body.text),
    }),
    route({
      method: 'patch',
      path: '/memory/:id',
      summary: 'Change a fact',
      tag,
      access: 'approve',
      params: Params,
      body: Body,
      response: MemoryFactResource,
      handler: ({ params, body }) =>
        memory.edit(params.id.toUpperCase(), body.text),
    }),
    route({
      method: 'delete',
      path: '/memory/:id',
      summary: 'Remove a fact, and erase its text',
      tag,
      access: 'approve',
      params: Params,
      response: Success,
      handler: async ({ params }) => {
        await memory.remove(params.id.toUpperCase());
        return done;
      },
    }),
    route({
      method: 'get',
      path: '/memory/proposals',
      summary:
        'Facts drafted from what you typed that wait for you, oldest first',
      tag,
      access: 'read',
      response: z.object({
        items: z.array(MemoryProposalResource),
        /** Whether the office drafts them, `memory.propose`. */
        enabled: z.boolean(),
      }),
      handler: async () => ({
        items: await memory.proposals(),
        enabled: memory.proposes,
      }),
    }),
    route({
      method: 'post',
      path: '/memory/proposals/:id/approve',
      summary:
        'Have the office remember a drafted fact, with your own text if you give one',
      tag,
      access: 'approve',
      params: IdParams,
      body: z.strictObject({ text: Body.shape.text.optional() }),
      status: 201,
      response: MemoryFactResource,
      handler: ({ params, body }) =>
        memory.approve(params.id.toUpperCase(), body.text),
    }),
    route({
      method: 'post',
      path: '/memory/proposals/:id/reject',
      summary: 'Turn a drafted fact down, and erase its text',
      tag,
      access: 'approve',
      params: IdParams,
      response: Success,
      handler: async ({ params }) => {
        await memory.reject(params.id.toUpperCase());
        return done;
      },
    }),
  ];
}
