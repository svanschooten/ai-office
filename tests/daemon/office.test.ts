import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Office } from '../../src/orchestration/office';
import * as loader from '../../src/data/config/loader';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

vi.mock('../../src/data/config/loader', () => ({
  loadBackendsConfig: vi.fn(),
  saveBackendsConfig: vi.fn(),
}));

describe('Office', () => {
  const projectRoot = '/test-project';
  let office: Office;
  let testHome: string;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(async () => {
    originalEnv = process.env;
    testHome = path.join(
      os.tmpdir(),
      `ai-office-test-office-${Math.random().toString(36).slice(2)}`
    );
    process.env = { ...originalEnv, AI_OFFICE_HOME: testHome };

    office = new Office(projectRoot);
    await office.initialize();
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await office.close();
    process.env = originalEnv;
    if (fs.existsSync(testHome)) {
      fs.rmSync(testHome, { recursive: true, force: true });
    }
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
      expect(updated.has_api_key).toBe(true);
      expect(JSON.stringify(updated)).not.toContain('new-key');
      expect(loader.saveBackendsConfig).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          backends: { openai: expect.objectContaining({ api_key: 'new-key' }) },
        })
      );
    });

    it('removes a field set to null and drops unknown fields', () => {
      vi.mocked(loader.loadBackendsConfig).mockReturnValue({
        backends: { openai: { type: 'openai', api_key: 'old-key' } },
      } as any);

      office.updateBackend('openai', {
        api_key: null,
        api_key_env: 'OPENAI_API_KEY',
        bogus: 'x',
      });
      const saved = vi.mocked(loader.saveBackendsConfig).mock.calls.at(-1)![1];
      expect(saved.backends.openai).not.toHaveProperty('api_key');
      expect(saved.backends.openai).not.toHaveProperty('bogus');
      expect(saved.backends.openai).toMatchObject({
        type: 'openai',
        api_key_env: 'OPENAI_API_KEY',
      });
    });

    it('never returns API keys from any backend call', () => {
      const SECRET = 'sk-super-secret-value';
      const config = () =>
        ({
          backends: { openai: { type: 'openai', api_key: SECRET } },
        }) as any;
      vi.mocked(loader.loadBackendsConfig).mockImplementation(config);

      const responses = [
        office.listBackends(),
        office.getBackend('openai'),
        office.addBackend('other', { type: 'anthropic', api_key: SECRET }),
        office.updateBackend('openai', { url: 'https://example.com' }),
      ];
      for (const r of responses) {
        expect(JSON.stringify(r)).not.toContain(SECRET);
      }
      expect(office.listBackends()[0]).toMatchObject({
        has_api_key: true,
        api_key_source: 'literal',
      });
    });
  });

  describe('Projects', () => {
    it('should manage projects', async () => {
      const project: any = {
        id: 'project-1',
        description: 'test',
        status: 'analyzing',
        rootDirectory: path.join(testHome, 'project'),
      };
      await office.addProject(project);

      expect(office.listProjects()).toHaveLength(1);
      expect(office.getProject('project-1')).toEqual(project);

      await office.updateProject('project-1', { description: 'updated' });
      expect(office.getProject('project-1')?.description).toBe('updated');

      await office.pauseProject('project-1');
      expect(office.getProject('project-1')?.status).toBe('paused');

      await office.deleteProject('project-1');
      expect(office.listProjects()).toHaveLength(0);
    });
  });

  describe('Inbox', () => {
    it('should delegate respondToInbox to CEO', async () => {
      const mockCEO = {
        respondToInbox: vi.fn().mockResolvedValue(undefined),
      };
      office.setCEO(mockCEO);
      await office.respondToInbox('msg-1', 'Response');
      expect(mockCEO.respondToInbox).toHaveBeenCalledWith('msg-1', 'Response');
    });
  });
});
