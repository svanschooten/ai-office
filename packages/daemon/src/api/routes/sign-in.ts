/** Signing in with Google for a connection. No answer holds a secret. */
import { z } from 'zod';
import {
  CONNECTION_ID,
  CONNECTION_SERVICE_IDS,
} from '@svanschooten/ai-office-core/connections';
import { route, type Route } from '../route';
import { SignInResource, Success } from '../schemas/resources';
import { done } from './common';
import type { ApiDeps } from './deps';

const tag = 'connections';

const Id = z
  .string()
  .regex(CONNECTION_ID, 'use at most 20 small letters, digits and dashes');
const Params = z.strictObject({ id: Id });

const client = z.string().trim().min(1).max(500);

export function signInRoutes({ signIns }: ApiDeps): Route[] {
  return [
    route({
      method: 'post',
      path: '/connections/sign-in',
      summary: 'Start signing in with Google; open the address that comes back',
      tag,
      access: 'admin',
      body: z.strictObject({
        /** The connection's name. */
        id: Id,
        /** For a new one; leave out to sign in again. */
        service: z.enum(CONNECTION_SERVICE_IDS).optional(),
        /** Also send and change; else only read, or as before. */
        sending: z.boolean().optional(),
        /** Your own Google client; kept, and left out the next time. */
        client_id: client.optional(),
        client_secret: client.optional(),
      }),
      status: 201,
      response: z.object({ id: z.string(), address: z.string() }),
      handler: ({ body }) =>
        signIns.start({
          id: body.id,
          service: body.service,
          sending: body.sending,
          clientId: body.client_id,
          clientSecret: body.client_secret,
        }),
    }),
    route({
      method: 'get',
      path: '/connections/sign-in/:id',
      summary: 'How a sign-in is going',
      tag,
      access: 'admin',
      params: Params,
      response: SignInResource,
      handler: ({ params }) => signIns.status(params.id),
    }),
    route({
      method: 'post',
      path: '/connections/sign-in/:id/finish',
      summary:
        "Finish with the address Google sent you to, when its page didn't load",
      tag,
      access: 'admin',
      params: Params,
      body: z.strictObject({ address: z.string().min(1).max(5000) }),
      response: SignInResource,
      handler: ({ params, body }) => signIns.finish(params.id, body.address),
    }),
    route({
      method: 'delete',
      path: '/google-client',
      summary: 'Forget your Google client; connections that are there go on',
      tag,
      access: 'admin',
      response: Success,
      handler: () => {
        signIns.forgetClient();
        return done;
      },
    }),
  ];
}
