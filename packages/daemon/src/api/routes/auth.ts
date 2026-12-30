import { z } from 'zod';
import { ApiToken, SCOPES } from '@svanschooten/ai-office-core/auth';
import {
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import { bearerToken, cookie, SESSION_COOKIE } from '../auth/authenticator';
import { browserName } from '../auth/browser-name';
import { LINK_SECONDS, TICKET_SECONDS } from '../auth/grants';
import {
  MAX_REMEMBERED_SECONDS,
  REMEMBERED_SECONDS,
  SESSION_SECONDS,
} from '../auth/sessions';
import { ApiError } from '../errors';
import { PageQuery, byAge, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import {
  BrowserSessionResource,
  Success,
  TokenResource,
} from '../schemas/resources';
import { DesktopProof, IdParams, done, requireProject } from './common';
import type { ApiDeps } from './deps';

const sessionCookie = (value: string, maxAge: number) =>
  `${SESSION_COOKIE}=${value}; Path=/api/v1; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

/** The first of two times; the second may be never. */
export function earliest(one: string, other: string | undefined): string {
  return other !== undefined && Date.parse(other) < Date.parse(one)
    ? other
    : one;
}

export function authRoutes(deps: ApiDeps): Route[] {
  const tag = 'auth';

  return [
    route({
      method: 'post',
      path: '/auth/session',
      summary:
        'Start a browser session: a token, or the code of a sign-in link, for an HttpOnly cookie',
      tag,
      access: 'public',
      body: z.strictObject({
        token: z.string().min(1).optional(),
        /** From `POST /auth/sign-in-link`, instead of a token. */
        code: z.string().min(1).optional(),
        /** Stay signed in while the browser is used; a link says so itself. */
        remember: z.boolean().optional(),
      }),
      status: 201,
      response: z.object({
        name: z.string(),
        scopes: z.array(z.enum(SCOPES)),
        expiresIn: z.number(),
      }),
      handler: async ({ body, request, setHeader, identify }) => {
        const { code } = body;
        const secret = code ?? body.token ?? bearerToken(request.headers);
        if (secret === undefined) {
          throw new ApiError('unauthorized', 'Send the token to sign in with');
        }
        if (code !== undefined && body.token !== undefined) {
          throw new ValidationError('code', 'give a code or a token, not both');
        }
        if (code !== undefined && body.remember !== undefined) {
          throw new ValidationError(
            'remember',
            'the sign-in link says whether to: ask for it when making one'
          );
        }
        let remember = body.remember === true;
        let onComputer = false;
        const principal = await deps.auth.check(
          request.address,
          code === undefined ? 'token' : 'link',
          secret,
          async () => {
            if (code === undefined) return deps.auth.tokens.verify(secret);
            const grant = deps.auth.links.take(code);
            remember = grant?.remember === true;
            onComputer = grant?.onComputer === true;
            return grant === undefined
              ? undefined
              : deps.auth.tokens.live(grant.tokenId);
          }
        );
        identify(principal);
        // The browser drops the cookie it had: nothing else would end that one
        const before = cookie(request.headers, SESSION_COOKIE);
        if (before !== undefined) await deps.auth.sessions.end(before);
        const { secret: session } = await deps.auth.sessions.start(
          principal.tokenId,
          { client: request.headers['user-agent'], remember, onComputer }
        );
        if (before !== undefined) await deps.streams.recheck();
        // The daemon ends it when unused; the cookie only has to last
        const cookieAge = remember ? MAX_REMEMBERED_SECONDS : SESSION_SECONDS;
        setHeader('Set-Cookie', sessionCookie(session, cookieAge));
        return {
          ...principal,
          expiresIn: remember ? REMEMBERED_SECONDS : SESSION_SECONDS,
        };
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
      handler: async ({ request, setHeader }) => {
        const session = cookie(request.headers, SESSION_COOKIE);
        if (session !== undefined) await deps.auth.sessions.end(session);
        await deps.streams.recheck();
        setHeader('Set-Cookie', sessionCookie('', 0));
        return done;
      },
    }),
    route({
      method: 'patch',
      path: '/auth/session',
      summary:
        "Say whether this browser is on the office's own computer, and so may open files there",
      tag,
      access: 'admin',
      body: z.strictObject({ onComputer: z.boolean() }),
      response: Success,
      handler: async ({ body, principal: { via, sessionId } }) => {
        if (via !== 'session' || sessionId === undefined) {
          throw new ApiError(
            'forbidden',
            'Only a browser can say this of itself'
          );
        }
        await deps.auth.sessions.setOnComputer(sessionId, body.onComputer);
        return done;
      },
    }),
    route({
      method: 'get',
      path: '/auth/sessions',
      summary: 'The browsers that are signed in, with any token',
      tag,
      access: 'admin',
      query: PageQuery,
      response: pageOf(BrowserSessionResource),
      handler: async ({ query, principal }) => {
        const tokens = await deps.auth.tokens.usable();
        const sessions = (await deps.auth.sessions.list()).flatMap(session => {
          const token = tokens.get(session.tokenId);
          if (token === undefined) return [];
          return {
            ...session,
            browser: browserName(session.client),
            token: token.name,
            // It ends with its token, if that is sooner
            expiresAt: earliest(session.expiresAt, token.expiresAt),
            current: session.id === principal.sessionId,
          };
        });
        return paginate(sessions, query, byAge);
      },
    }),
    route({
      method: 'delete',
      path: '/auth/sessions/:id',
      summary: 'Sign a browser out; its token keeps working',
      tag,
      access: 'admin',
      params: IdParams,
      response: Success,
      handler: async ({ params }) => {
        if (!(await deps.auth.sessions.endById(params.id))) {
          throw new NotFoundError('Session', params.id);
        }
        await deps.streams.recheck();
        return done;
      },
    }),
    route({
      method: 'post',
      path: '/auth/sign-in-link',
      summary:
        'A code that signs a browser in once, with the rights of your token',
      tag,
      access: 'authenticated',
      forProjects: 'unrestricted',
      body: z.strictObject({
        /** Whether the browser it signs in stays so while it is used. */
        remember: z.boolean().optional(),
        proof: DesktopProof.describe(
          "What `POST /desktop/proof` wrote in the office's home, if the browser is opened on the office's own computer. It may then open files there."
        ),
      }),
      status: 201,
      response: z.object({ code: z.string(), expiresIn: z.number() }),
      handler: ({ principal, body }) => {
        // A session could otherwise renew itself for ever
        if (principal.via !== 'token') {
          throw new ApiError(
            'forbidden',
            'Only a token can make a sign-in link: send `Authorization: Bearer <token>`'
          );
        }
        if (body.proof !== undefined) {
          deps.desktopProofs.require(body.proof, principal.tokenId);
        }
        return {
          code: deps.auth.links.issue({
            tokenId: principal.tokenId,
            remember: body.remember === true,
            onComputer: body.proof !== undefined,
          }),
          expiresIn: LINK_SECONDS,
        };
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
          ticket: deps.auth.tickets.issue({
            tokenId: principal.tokenId,
            sessionId: principal.sessionId,
          }),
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
        await deps.streams.recheck();
        return done;
      },
    }),
  ];
}
