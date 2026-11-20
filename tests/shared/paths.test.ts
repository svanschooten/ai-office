import { describe, it, expect } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import {
  getAIOfficeHome,
  getConfigDir,
  getPositionsDir,
  getLogsDir,
  resolvePath,
} from '../../src/shared/paths';

describe('paths', () => {
  describe('getAIOfficeHome', () => {
    it('defaults to ~/.ai-office', () => {
      expect(getAIOfficeHome({})).toBe(path.join(os.homedir(), '.ai-office'));
    });

    it('uses AI_OFFICE_HOME', () => {
      expect(getAIOfficeHome({ AI_OFFICE_HOME: '/tmp/custom' })).toBe(
        path.resolve('/tmp/custom')
      );
    });

    it('expands ~ in AI_OFFICE_HOME', () => {
      expect(getAIOfficeHome({ AI_OFFICE_HOME: '~/custom' })).toBe(
        path.join(os.homedir(), 'custom')
      );
    });
  });

  describe('home folders', () => {
    it('are always inside the home folder, with no fallback', () => {
      expect(getConfigDir('/h')).toBe(path.join('/h', 'config'));
      expect(getPositionsDir('/h')).toBe(path.join('/h', 'positions'));
      expect(getLogsDir('/h')).toBe(path.join('/h', 'log'));
    });
  });

  describe('resolvePath', () => {
    it('maps ~/.ai-office to the given home', () => {
      expect(resolvePath('~/.ai-office/data', '/h')).toBe(
        path.join('/h', 'data')
      );
      expect(resolvePath('~/.ai-office', '/h')).toBe(path.join('/h'));
    });

    it('does not treat ~/.ai-office-other as the home', () => {
      expect(resolvePath('~/.ai-office-other', '/h')).toBe(
        path.join(os.homedir(), '.ai-office-other')
      );
    });

    it('resolves ~ to the user home directory', () => {
      expect(resolvePath('~/test')).toBe(path.join(os.homedir(), 'test'));
    });

    it('resolves relative and absolute paths', () => {
      expect(resolvePath('./test')).toBe(path.resolve('./test'));
      expect(resolvePath('/abs/path')).toBe(path.resolve('/abs/path'));
    });
  });
});
