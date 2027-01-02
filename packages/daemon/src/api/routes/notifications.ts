import { z } from 'zod';
import type { Principal } from '@svanschooten/ai-office-core/auth';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import type { Phone } from '../../runtime/push/phones';
import { browserName } from '../auth/browser-name';
import { ApiError } from '../errors';
import { PageQuery, byAge, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import {
  NotificationsResource,
  PhoneResource,
  PhoneTestResource,
  Success,
  ThisPhoneResource,
} from '../schemas/resources';
import { earliest } from './auth';
import { IdParams, done } from './common';
import type { ApiDeps } from './deps';

const shown = (
  { id, session, token, createdAt }: Phone,
  { sessionId }: Principal
) => ({
  id,
  browser: browserName(session.client),
  token: token.name,
  remembered: session.remembered,
  current: session.id === sessionId,
  createdAt,
  expiresAt: earliest(session.expiresAt, token.expiresAt),
});

/** The browser session a phone is told for. */
function sessionOf({ via, sessionId }: Principal): string {
  if (via !== 'session' || sessionId === undefined) {
    throw new ApiError(
      'forbidden',
      'Only a browser that is signed in can do this for itself'
    );
  }
  return sessionId;
}

export function notificationRoutes({ ceo, phones }: ApiDeps): Route[] {
  const tag = 'inbox';
  /** Itself; no project is shown, and what it is told of is limited. */
  const itself = { tag, access: 'read', forProjects: 'unrestricted' } as const;
  const own = async (principal: Principal) => {
    const sessionId = sessionOf(principal);
    return (await phones.list()).find(p => p.session.id === sessionId);
  };

  return [
    route({
      method: 'get',
      path: '/notifications',
      summary:
        'What to tell you of without looking: everything that waits for you and what ended; a kind on none is counted, not told',
      tag: 'inbox',
      access: 'read',
      forProjects: 'filtered',
      response: NotificationsResource,
      handler: async ({ principal: { projects } }) => {
        const { settings, items } = await ceo.notifications.read();
        return {
          ...settings,
          items: items.filter(
            ({ projectId }) =>
              projects === undefined || projects.includes(projectId ?? '')
          ),
        };
      },
    }),
    route({
      ...itself,
      method: 'get',
      path: '/notifications/phone',
      summary:
        'Whether this browser is told while the web UI is closed, and the key to turn that on with',
      response: ThisPhoneResource,
      handler: async ({ principal }) => {
        const phone = await own(principal);
        return {
          publicKey: phones.publicKey(),
          phone: phone && shown(phone, principal),
        };
      },
    }),
    route({
      ...itself,
      method: 'put',
      path: '/notifications/phone',
      summary: 'Tell this browser while the web UI is closed (Web Push)',
      body: z.strictObject({
        /** The address at the browser's push service, `PushSubscription.endpoint`. */
        endpoint: z.string().min(1).max(2000),
        keys: z.strictObject({
          p256dh: z.string().min(1).max(200),
          auth: z.string().min(1).max(100),
        }),
      }),
      response: Success,
      handler: async ({ principal, body: { endpoint, keys } }) => {
        await phones.add(sessionOf(principal), { endpoint, ...keys });
        return done;
      },
    }),
    route({
      ...itself,
      method: 'delete',
      path: '/notifications/phone',
      summary: 'No longer tell this browser while the web UI is closed',
      response: Success,
      handler: async ({ principal }) => {
        const phone = await own(principal);
        if (phone !== undefined) await phones.remove(phone.id);
        return done;
      },
    }),
    route({
      ...itself,
      method: 'post',
      path: '/notifications/phone/test',
      summary: 'Send this browser a test notification',
      response: PhoneTestResource,
      handler: async ({ principal }) => {
        const phone = await own(principal);
        if (phone === undefined) throw new NotFoundError('Phone', 'this one');
        return phones.test(phone.id);
      },
    }),
    route({
      method: 'get',
      path: '/notifications/phones',
      summary: 'The phones that are told while the web UI is closed',
      tag,
      access: 'admin',
      query: PageQuery,
      response: pageOf(PhoneResource),
      handler: async ({ query, principal }) =>
        paginate(
          (await phones.list()).map(p => shown(p, principal)),
          query,
          byAge
        ),
    }),
    route({
      method: 'post',
      path: '/notifications/phones/:id/test',
      summary: 'Send a phone a test notification',
      tag,
      access: 'admin',
      params: IdParams,
      response: PhoneTestResource,
      handler: ({ params }) => phones.test(params.id),
    }),
    route({
      method: 'delete',
      path: '/notifications/phones/:id',
      summary: 'No longer tell a phone; it stays signed in',
      tag,
      access: 'admin',
      params: IdParams,
      response: Success,
      handler: async ({ params }) => {
        if (!(await phones.remove(params.id))) {
          throw new NotFoundError('Phone', params.id);
        }
        return done;
      },
    }),
  ];
}
