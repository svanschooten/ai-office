import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import {
  getAIOfficeHome,
  getConfigDir,
  getPositionsDir,
  getLogsDir,
  resolvePath,
} from '../../src/shared/paths';

vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof import('fs')>('fs');
  return {
    ...actual,
    existsSync: vi.fn(),
  };
});

describe('paths', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    vi.mocked(fs.existsSync).mockReset();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('getAIOfficeHome', () => {
    it('should return default home directory', () => {
      delete process.env.AI_OFFICE_HOME;
      const home = getAIOfficeHome();
      expect(home).toBe(path.join(os.homedir(), '.ai-office'));
    });

    it('should return custom home directory from env', () => {
      process.env.AI_OFFICE_HOME = '/tmp/custom-ai-office';
      const home = getAIOfficeHome();
      expect(home).toBe(path.resolve('/tmp/custom-ai-office'));
    });

    it('should handle ~ in custom home directory', () => {
      process.env.AI_OFFICE_HOME = '~/custom-ai-office';
      const home = getAIOfficeHome();
      expect(home).toBe(path.join(os.homedir(), 'custom-ai-office'));
    });
  });

  describe('getConfigDir', () => {
    it('should return user config dir if it exists', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      const configDir = getConfigDir();
      expect(configDir).toBe(path.join(getAIOfficeHome(), 'config'));
    });

    it('should return project root config dir if user config does not exist', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const projectRoot = '/project';
      const configDir = getConfigDir(projectRoot);
      expect(configDir).toBe(path.join(projectRoot, 'config'));
    });

    it('should return user config dir if user config does not exist and no project root', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const configDir = getConfigDir();
      expect(configDir).toBe(path.join(getAIOfficeHome(), 'config'));
    });
  });

  describe('getPositionsDir', () => {
    it('should return user positions dir if it exists', () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      const positionsDir = getPositionsDir();
      expect(positionsDir).toBe(path.join(getAIOfficeHome(), 'positions'));
    });

    it('should return project root positions dir if user positions do not exist', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const projectRoot = '/project';
      const positionsDir = getPositionsDir(projectRoot);
      expect(positionsDir).toBe(path.join(projectRoot, 'positions'));
    });

    it('should return user positions dir if user positions do not exist and no project root', () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      const positionsDir = getPositionsDir();
      expect(positionsDir).toBe(path.join(getAIOfficeHome(), 'positions'));
    });
  });

  describe('getLogsDir', () => {
    it('should return logs directory in AI_OFFICE_HOME', () => {
      const logsDir = getLogsDir();
      expect(logsDir).toBe(path.join(getAIOfficeHome(), 'log'));
    });
  });

  describe('resolvePath', () => {
    it('should resolve ~ to home directory', () => {
      const resolved = resolvePath('~/test');
      expect(resolved).toBe(path.join(os.homedir(), 'test'));
    });

    it('should resolve relative paths', () => {
      const resolved = resolvePath('./test');
      expect(resolved).toBe(path.resolve('./test'));
    });

    it('should return absolute paths as is (resolved)', () => {
      const absPath = path.resolve('/abs/path');
      const resolved = resolvePath(absPath);
      expect(resolved).toBe(absPath);
    });
  });
});
