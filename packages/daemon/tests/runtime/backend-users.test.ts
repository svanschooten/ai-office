import { describe, it, expect } from 'vitest';
import {
  backendUsers,
  BackendUserSources,
} from '../../src/runtime/backend-users';

const template = (id: string, level: string, file: string, backend?: string) =>
  ({
    config: { id, default_backend: backend },
    level,
    file,
  }) as any;

const sources = (
  overrides: Partial<BackendUserSources> = {}
): BackendUserSources => ({
  workers: async () => [],
  teams: async () => [],
  ceoBackend: () => 'local',
  templates: () => [],
  projectRoots: () => [],
  settings: () => ({ context: {} as any }),
  ...overrides,
});

describe('backendUsers', () => {
  it('finds nothing for a backend nobody names', async () => {
    expect(await backendUsers('spare', sources())).toEqual([]);
  });

  it('names the CEO, workers, templates and settings that use it', async () => {
    const shared = template('coder', 'user', '/home/coder.yaml', 'cloud');
    const uses = await backendUsers(
      'cloud',
      sources({
        ceoBackend: () => 'cloud',
        workers: async () => [
          { config: { id: 'w1', name: 'Ada', backend: 'cloud' } },
          { config: { id: 'w2', name: 'Bob', backend: 'local' } },
        ],
        teams: async () => [
          {
            id: 't1',
            projectId: 'p1',
            slots: [
              { slot_id: 'coder-1', backend: 'cloud' },
              { slot_id: 'pm-1', backend: 'local' },
            ],
          },
        ],
        templates: root =>
          root === undefined
            ? [shared, template('writer', 'builtin', '/pkg/writer.yaml')]
            : // A project sees the shared template too: listed once
              [
                shared,
                template('poet', 'project', `${root}/poet.yaml`, 'cloud'),
              ],
        projectRoots: () => ['/p1'],
        settings: () => ({
          default_backend: 'cloud',
          context: { summary_backend: 'cloud' } as any,
          lessons: { backend: 'cloud' } as any,
        }),
      })
    );

    expect(uses.map(u => u.path)).toEqual([
      'ceo',
      'workers.w1',
      'teams.t1.slots.coder-1',
      'positions.coder',
      'positions.poet',
      'settings.default_backend',
      'settings.context.summary_backend',
      'settings.lessons.backend',
    ]);
    expect(uses[1]!.message).toBe('Ada uses it');
  });
});
