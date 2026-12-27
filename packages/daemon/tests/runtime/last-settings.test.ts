import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { getConfigDir } from '@svanschooten/ai-office-core/paths';
import {
  previousConfig,
  readLastSettings,
  saveLastSettings,
} from '../../src/runtime/last-settings';

describe('the settings the office last ran with', () => {
  let home: string;
  const save = (text: string) => {
    fs.mkdirSync(getConfigDir(home), { recursive: true });
    fs.writeFileSync(path.join(getConfigDir(home), 'config.yaml'), text);
  };
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-last-'));
    // Makes the home folder's other files
    loadOfficeConfig({ home });
    save('server: { port: 5400 }\nexecution: { env: { KEY: secret } }\n');
    saveLastSettings(home, loadOfficeConfig({ home }).global);
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it('come back as they were, readable by their owner only', () => {
    expect(readLastSettings(home)).toEqual(loadOfficeConfig({ home }).global);
    const file = path.join(home, 'last-settings.json');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('are used whole when config.yaml does not load', () => {
    save('server: [');
    const previous = previousConfig(home, new Error('bad yaml'))!;
    expect(previous.config.server.port).toBe(5400);
    expect(previous.refused).toEqual({ keys: [], error: 'bad yaml' });
  });

  it('come with an error that quotes nothing of config.yaml', () => {
    save('execution: { env: { KEY: "sk-SECRET" oops } }\n');
    expect(() => loadOfficeConfig({ home })).toThrow(/config\.yaml: .*line 1/);
    expect(() => loadOfficeConfig({ home })).not.toThrow(/SECRET/);
  });

  it('do not help when another file is the one that is wrong', () => {
    fs.writeFileSync(path.join(getConfigDir(home), 'backends.yaml'), '[');
    expect(previousConfig(home, new Error('bad backends'))).toBeUndefined();
  });

  it('drop a setting they did not have', () => {
    save(
      'server: { port: 5400 }\nexecution: { env: { KEY: secret } }\nworkspace_roots: [/gone]\n'
    );
    const previous = previousConfig(
      home,
      new Error('no folder'),
      loadOfficeConfig({ home })
    )!;
    expect(previous.refused.keys).toEqual(['workspace_roots']);
    expect(previous.config.global).not.toHaveProperty('workspace_roots');
  });

  it('are not used when there are none, or they are damaged', () => {
    fs.writeFileSync(path.join(home, 'last-settings.json'), '{');
    expect(previousConfig(home, new Error('x'))).toBeUndefined();
    fs.rmSync(path.join(home, 'last-settings.json'));
    expect(previousConfig(home, new Error('x'))).toBeUndefined();
  });
});
