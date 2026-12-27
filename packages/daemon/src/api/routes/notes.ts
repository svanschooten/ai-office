import { z } from 'zod';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import {
  listNotes,
  readNotes,
  writerOf,
  type NotesFile,
} from '../../runtime/worker-notes';
import { PageQuery, pageOf, paginate } from '../pagination';
import { Route, route } from '../route';
import { NotesDetailResource, NotesResource } from '../schemas/resources';
import { IdParams, requireProject } from './common';
import type { ApiDeps } from './deps';

export function noteRoutes(deps: ApiDeps): Route[] {
  const tag = 'projects';

  /** Also of who left: their notes stay. */
  const withWriters = async (files: NotesFile[]) => {
    const workers = files.length === 0 ? [] : await deps.workers.list();
    const configs = workers.map(w => w.config);
    return files.map(file => {
      const writer = writerOf(file, configs);
      if (writer === undefined) return file;
      const { id, name, position } = writer;
      return { ...file, worker: { id, name, position } };
    });
  };

  return [
    route({
      method: 'get',
      path: '/projects/:id/notes',
      summary: "The notes the project's workers keep for later, one file each",
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams,
      query: PageQuery,
      response: pageOf(NotesResource),
      handler: async ({ params, query }) => {
        const { rootDirectory } = requireProject(deps, params.id);
        const page = paginate(listNotes(rootDirectory), query, n => n.id);
        return { ...page, items: await withWriters(page.items) };
      },
    }),
    route({
      method: 'get',
      path: '/projects/:id/notes/:notes',
      summary: 'The notes of one worker, with their text',
      tag,
      access: 'read',
      forProjects: ({ params }) => params.id,
      params: IdParams.extend({ notes: z.string().min(1) }),
      response: NotesDetailResource,
      handler: async ({ params }) => {
        const { rootDirectory } = requireProject(deps, params.id);
        // Only what the list has: never a path that was asked for
        const file = listNotes(rootDirectory).find(n => n.id === params.notes);
        if (file === undefined) throw new NotFoundError('Notes', params.notes);
        const [found] = await withWriters([file]);
        return { ...found, ...readNotes(rootDirectory, file) };
      },
    }),
  ];
}
