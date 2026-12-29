import { Route, route } from '../route';
import { NotificationsResource } from '../schemas/resources';
import type { ApiDeps } from './deps';

export function notificationRoutes({ ceo }: ApiDeps): Route[] {
  return [
    route({
      method: 'get',
      path: '/notifications',
      summary:
        'What to tell you of without looking: what waits for you and what ended, of the kinds you want to hear of',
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
  ];
}
