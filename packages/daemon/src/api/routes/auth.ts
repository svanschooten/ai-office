import { z } from 'zod';
import { ApiToken, SCOPES } from '@svanschooten/ai-office-core/auth';
import {
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import { bearerToken, cookie, SESSION_COOKIE } from '../auth/authenticator';
import { SESSION_SECONDS, TICKET_SECONDS } from '../auth/grants';
import { ApiError } from '../errors';
import { PageQuery, byAge, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import { Success, TokenResource } from '../schemas/resources';
import { IdParams, done, requireProject } from './common';
import type { ApiDeps } from './deps';

const sessionCookie = (value: string, maxAge: number) =>
  `${SESSION_COOKIE}=${value}; Path=/api/v1; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

export function authRoutes(deps: ApiDeps): Route[] {
  const tag = 'auth';

  return [
    route({
      method: 'post',
      path: '/auth/session',
      summary: 'Start a browser session: a token for an HttpOnly cookie',
      tag,
      access: 'public',
      body: z.strictObject({ token: z.string().min(1).optional() }),
      status: 201,
      response: z.object({
        name: z.string(),
        scopes: z.array(z.enum(SCOPES)),
        expiresIn: z.number(),
      }),
      handler: async ({ body, request, setHeader, identify }) => {
        const secret = body.token ?? bearerToken(request.headers);
        if (secret === undefined) {
          throw new ApiError('unauthorized', 'Send the token to sign in with');
        }
        const principal = await deps.auth.check(
          request.address,
          'token',
          secret,
          () => deps.auth.tokens.verify(secret)
        );
        identify(principal);
        const session = deps.auth.sessions.issue(principal.tokenId);
        setHeader('Set-Cookie', sessionCookie(session, SESSION_SECONDS));
        return { ...principal, expiresIn: SESSION_SECONDS };
      },
    }),
    route({
      method: 'delete',
      path: '/auth/session',
      summary: 'End the browser session',
      tag,
      access: 'authenticated',
      forProjects: 'unrestricted',
      response: Success,
      handler: ({ request, setHeader }) => {
        const session = cookie(request.headers, SESSION_COOKIE);
        if (session !== undefined) deps.auth.sessions.end(session);
        setHeader('Set-Cookie', sessionCookie('', 0));
        return done;
      },
    }),
    route({
      method: 'post',
      path: '/auth/stream-ticket',
      summary: 'A single-use ticket to open a stream with, as `?ticket=`',
      tag,
      access: 'read',
      forProjects: 'unrestricted',
      status: 201,
      response: z.object({ ticket: z.string(), expiresIn: z.number() }),
      handler: ({ principal }) => {
        if (principal.via === 'socket') {
          throw new ValidationError(
            'ticket',
            'the local socket needs none, and a ticket stands for a token'
          );
        }
        return {
          ticket: deps.auth.tickets.issue(principal.tokenId),
          expiresIn: TICKET_SECONDS,
        };
      },
    }),

    route({
      method: 'get',
      path: '/tokens',
      summary: 'Access tokens, revoked ones included',
      tag: 'tokens',
      access: 'admin',
      query: PageQuery,
      response: pageOf(TokenResource),
      handler: async ({ query }) =>
        paginate(await deps.auth.tokens.list(), query, byAge),
    }),
    route({
      method: 'post',
      path: '/tokens',
      summary: 'Create a token; it is shown only in this answer',
      tag: 'tokens',
      access: 'admin',
      body: z.strictObject({
        name: z.string().trim().min(1).max(100),
        scopes: z.array(z.enum(SCOPES)).min(1),
        /** Limit the token to these projects. */
        projects: z.array(z.string().min(1)).min(1).max(100).optional(),
        expiresAt: z.iso
          .datetime({ offset: true })
          .refine(v => Date.parse(v) > Date.now(), 'must be in the future')
          .optional(),
      }),
      status: 201,
      response: z.object({ ...TokenResource.shape, token: z.string() }),
      handler: async ({ body }) => {
        for (const id of body.projects ?? []) requireProject(deps, id);
        const created: ApiToken & { secret: string } =
          await deps.auth.tokens.create(body);
        return { ...created, token: created.secret };
      },
    }),
    route({
      method: 'delete',
      path: '/tokens/:id',
      summary: 'Revoke a token; it stops working at once',
      tag: 'tokens',
      access: 'admin',
      params: IdParams,
      response: Success,
      handler: async ({ params }) => {
        if (!(await deps.auth.tokens.revoke(params.id))) {
          throw new NotFoundError('Active token', params.id);
        }
        return done;
      },
    }),
  ];
}
