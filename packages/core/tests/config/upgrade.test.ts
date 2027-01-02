/**
 * An office made by 0.8.0 keeps what it did. The files in
 * `fixtures/office-0.8.0` are as that release made them.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MODEL_BEFORE_0_9,
  chooseModel,
  positionChoice,
  loadOfficeConfig,
  templateVersion,
} from '../../src/config';
import { loadPositionConfig } from '../../src/config/loader';

const OLD = path.join(__dirname, '..', 'fixtures', 'office-0.8.0');
const old = (file: string) => fs.readFileSync(path.join(OLD, file), 'utf8');

let home: string;

const put = (file: string, text: string) => {
  const target = path.join(home, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
};
const read = (file: string) => fs.readFileSync(path.join(home, file), 'utf8');
const load = (initialize = true) =>
  loadOfficeConfig({ home, env: {}, initialize });
const runs = (id: string) => {
  const { config } = load().positions.find(id)!;
  return [config.default_backend, config.default_model];
};
const KEPT = [MODEL_BEFORE_0_9.backend, MODEL_BEFORE_0_9.model];

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'upgrade-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('an office from 0.8.0', () => {
  beforeEach(() => {
    put('config/config.yaml', old('config.yaml'));
    put('config/backends.yaml', old('backends.yaml'));
  });

  it('keeps the CEO and the shipped positions on LM Studio', () => {
    const office = load();
    expect(office.ceo).toMatchObject(MODEL_BEFORE_0_9);
    for (const template of office.positions.templates()) {
      expect([
        template.config.default_backend,
        template.config.default_model,
      ]).toEqual(KEPT);
    }
    // The same version as the template of 0.8.0: nothing looks changed
    expect(office.positions.find('coder')!.version).toBe(
      templateVersion(loadPositionConfig(path.join(OLD, 'coder.yaml')))
    );
    // Written down, with the file's own comments kept
    expect(read('config/config.yaml')).toContain('kept_models:');
    expect(read('config/config.yaml')).toContain(
      '# Prompt context: old conversation'
    );
  });

  it('keeps the positions there when the CEO is on a cloud model', () => {
    put(
      'positions/ceo.yaml',
      old('ceo.yaml')
        .replace('backend: lmstudio', 'backend: anthropic')
        .replace('model: qwen3.5-4b', 'model: claude')
    );
    const office = load();
    expect(office.ceo).toMatchObject({ backend: 'anthropic' });
    expect(office.global.kept_models?.ceo).toBeUndefined();
    expect(runs('coder')).toEqual(KEPT);
  });

  it('keeps them there whatever default_backend says', () => {
    put(
      'config/config.yaml',
      old('config.yaml').replace(
        'default_backend: "lmstudio"',
        'default_backend: "anthropic"'
      )
    );
    expect(runs('coder')).toEqual(KEPT);
  });

  it('leaves your own copies as they say', () => {
    const coder = old('coder.yaml');
    put(
      'positions/coder.yaml',
      coder.replace('default_backend: lmstudio', 'default_backend: ollama')
    );
    // One that named nothing followed the CEO already
    put(
      'positions/mine.yaml',
      coder
        .replace('id: coder', 'id: mine')
        .replace(/^default_(backend|model):.*\n/gm, '')
    );
    expect(runs('coder')).toEqual(['ollama', 'qwen3.5-4b']);
    expect(runs('mine')).toEqual([undefined, undefined]);
  });

  // 0.8.0 hired every worker, through a proposal or without one, with what
  // the position named and the CEO's for the rest. `default_backend` was
  // never reached
  it('runs your own copy that names nothing or half as 0.8.0 did', () => {
    put(
      'config/config.yaml',
      old('config.yaml').replace(
        'default_backend: "lmstudio"',
        'default_backend: "elsewhere"'
      )
    );
    const bare = old('coder.yaml').replace(
      /^default_(backend|model):.*\n/gm,
      ''
    );
    put('positions/nothing.yaml', bare.replace('id: coder', 'id: nothing'));
    put(
      'positions/half.yaml',
      `${bare.replace('id: coder', 'id: half')}\ndefault_backend: ollama\n`
    );
    const office = load();
    const runsAs = (id: string) =>
      chooseModel(office.ceo, [positionChoice(office.positions.get(id))], {
        asBefore: office.global.kept_models?.positions !== undefined,
      });
    expect(runsAs('nothing')).toEqual(MODEL_BEFORE_0_9);
    expect(runsAs('half')).toEqual({
      backend: 'ollama',
      model: MODEL_BEFORE_0_9.model,
    });
  });

  it('lets the positions follow once kept_models.positions is gone', () => {
    load();
    const written = read('config/config.yaml');
    load();
    expect(read('config/config.yaml')).toBe(written);
    put('config/config.yaml', written.replace(/ {2}positions:\n.*\n.*\n/, ''));
    expect(runs('coder')).toEqual([undefined, undefined]);
    // The CEO has nowhere else to have its model from
    expect(load().ceo).toMatchObject(MODEL_BEFORE_0_9);
  });

  it('writes nothing when only looking', () => {
    const office = load(false);
    expect(office.ceo).toMatchObject(MODEL_BEFORE_0_9);
    expect(read('config/config.yaml')).toBe(old('config.yaml'));
  });
});

describe('a new office', () => {
  it('names no backend and no model anywhere', () => {
    const office = load();
    expect(office.backends.ids()).toEqual([]);
    expect(office.ceo).toMatchObject({ backend: '', model: '' });
    expect(office.global.kept_models).toEqual({});
    expect(office.global.context.summary_backend).toBeUndefined();
    for (const { config } of office.positions.templates()) {
      expect(config.default_backend).toBeUndefined();
      expect(config.default_model).toBeUndefined();
    }
  });
});
