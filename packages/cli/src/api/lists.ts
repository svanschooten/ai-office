/** Lists that more than one command needs, whole. */
import { allPages, type ApiClient } from './client';

export const listTasks = (client: ApiClient, projectId: string) =>
  allPages(query => client.getProjectsByIdTasks(projectId, query));

export const listWorkers = (client: ApiClient) =>
  allPages(query => client.getWorkers(query));
