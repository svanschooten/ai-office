import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Office } from '../../src/orchestration/office';
import * as loader from '../../src/data/config/loader';
import * as path from 'path';

vi.mock('../../src/data/config/loader', () => ({
  loadBackendsConfig: vi.fn(),
  saveBackendsConfig: vi.fn(),
}));

describe('Office', () => {
  const projectRoot = '/test-project';
  let office: Office;

  beforeEach(() => {
    office = new Office(projectRoot);
    vi.clearAllMocks();
  });

  describe('Backends', () => {
    it('should list backends', () => {
      vi.mocked(loader.loadBackendsConfig).mockReturnValue({
        backends: {
          openai: { type: 'openai', api_key: 'test' },
        },
      } as any);

      const backends = office.listBackends();
      expect(backends).toHaveLength(1);
      expect(backends[0].id).toBe('openai');
    });

    it('should get a backend by ID', () => {
      vi.mocked(loader.loadBackendsConfig).mockReturnValue({
        backends: {
          openai: { type: 'openai', api_key: 'test' },
        },
      } as any);

      const backend = office.getBackend('openai');
      expect(backend).toBeDefined();
      expect(backend?.id).toBe('openai');
    });

    it('should add a backend', () => {
      vi.mocked(loader.loadBackendsConfig).mockReturnValue({
        backends: {},
      } as any);

      const added = office.addBackend('anthropic', {
        type: 'anthropic',
        api_key: 'test',
      });
      expect(added.id).toBe('anthropic');
      expect(loader.saveBackendsConfig).toHaveBeenCalled();
    });

    it('should update a backend', () => {
      vi.mocked(loader.loadBackendsConfig).mockReturnValue({
        backends: {
          openai: { type: 'openai', api_key: 'test' },
        },
      } as any);

      const updated = office.updateBackend('openai', { api_key: 'new-key' });
      expect(updated.api_key).toBe('new-key');
      expect(loader.saveBackendsConfig).toHaveBeenCalled();
    });
  });

  describe('Tasks', () => {
    it('should manage tasks', () => {
      const task: any = { id: 'task-1', description: 'test' };
      office.addTask(task);

      expect(office.listTasks()).toHaveLength(1);
      expect(office.getTask('task-1')).toEqual(task);

      office.updateTask('task-1', { description: 'updated' });
      expect(office.getTask('task-1')?.description).toBe('updated');

      office.pauseTask('task-1');
      expect(office.getTask('task-1')?.status).toBe('paused');

      office.deleteTask('task-1');
      expect(office.listTasks()).toHaveLength(0);
    });
  });
});
