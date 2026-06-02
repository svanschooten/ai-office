import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Daemon } from '../../src/daemon/daemon';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

describe('Daemon Initialization', () => {
  let testHome: string;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = process.env;
    testHome = path.join(
      os.tmpdir(),
      `ai-office-test-${Math.random().toString(36).slice(2)}`
    );
    process.env = { ...originalEnv, AI_OFFICE_HOME: testHome };

    if (fs.existsSync(testHome)) {
      fs.rmSync(testHome, { recursive: true, force: true });
    }
  });

  afterEach(() => {
    process.env = originalEnv;
    if (fs.existsSync(testHome)) {
      fs.rmSync(testHome, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it('should initialize user home with default config and positions', () => {
    // We need to make sure the project root's config and positions exist
    // In the test environment, they should be at ../../config and ../../positions relative to the compiled JS
    // or just available in the workspace.

    const daemon = new Daemon();

    const configDir = path.join(testHome, 'config');
    const positionsDir = path.join(testHome, 'positions');
    const logsDir = path.join(testHome, 'log');

    expect(fs.existsSync(testHome)).toBe(true);
    expect(fs.existsSync(configDir)).toBe(true);
    expect(fs.existsSync(positionsDir)).toBe(true);
    expect(fs.existsSync(logsDir)).toBe(true);

    expect(fs.existsSync(path.join(configDir, 'config.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(positionsDir, 'ceo.yaml'))).toBe(true);
  });

  it('should not overwrite existing configuration', () => {
    fs.mkdirSync(path.join(testHome, 'config'), { recursive: true });
    const customConfig = 'custom: config';
    fs.writeFileSync(
      path.join(testHome, 'config', 'config.yaml'),
      customConfig
    );

    new Daemon();

    const content = fs.readFileSync(
      path.join(testHome, 'config', 'config.yaml'),
      'utf8'
    );
    expect(content).toBe(customConfig);
  });
});
