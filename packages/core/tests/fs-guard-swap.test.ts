import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  assertWriteAllowed,
  listFolderGuarded,
  readFileGuarded,
  resolveInside,
  writeFileGuarded,
} from '../src/fs-guard';

// Only Linux opens a file from an open folder
describe.skipIf(process.platform !== 'linux')(
  'a path that changes after its check',
  () => {
    const open = fs.openSync;
    let base: string;
    let root: string;
    let outside: string;
    const inRoot = (...names: string[]) => path.join(root, ...names);

    beforeEach(() => {
      base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'swap-')));
      root = path.join(base, 'proj');
      outside = path.join(base, 'outside');
      for (const folder of ['.git/hooks', '.ai-office/positions', 'door']) {
        fs.mkdirSync(inRoot(folder), { recursive: true });
      }
      fs.mkdirSync(outside);
      fs.writeFileSync(inRoot('.git/config'), 'token');
      fs.writeFileSync(inRoot('.ai-office/checks.yaml'), 'checks');
      fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
    });

    afterEach(() => {
      fs.openSync = open;
      syncBuiltinESMExports();
      fs.rmSync(base, { recursive: true, force: true });
    });

    const swap = (to: string) => {
      fs.renameSync(inRoot('door'), inRoot('aside'));
      fs.symlinkSync(to, inRoot('door'));
    };

    const check = (file: string) => {
      const target = resolveInside(root, file, { policy: {} });
      assertWriteAllowed(root, target, 5, {});
      return target;
    };

    /** Do something just before a file of this name is opened. */
    const beforeOpening = (name: string, act: () => void) => {
      let done = false;
      fs.openSync = (file, ...rest) => {
        if (!done && path.basename(String(file)) === name) {
          done = true;
          act();
        }
        return open(file, ...rest);
      };
      syncBuiltinESMExports();
    };

    // The office's own calls give no policy
    for (const policy of [{}, undefined]) {
      const by = policy === undefined ? 'without a policy' : 'with a policy';

      it(`writes nothing in a protected folder, ${by}`, () => {
        for (const [to, name] of [
          ['.git/hooks', 'pre-commit'],
          ['.ai-office/positions', 'dev.yaml'],
          ['.ai-office', 'checks.yaml'],
        ] as const) {
          const target = check(`door/${name}`);
          swap(inRoot(to));
          expect(() =>
            writeFileGuarded(root, target, 'owned', { policy })
          ).toThrow('Access denied');
          fs.rmSync(inRoot('door'));
          fs.renameSync(inRoot('aside'), inRoot('door'));
        }
        expect(fs.readdirSync(inRoot('.git/hooks'))).toEqual([]);
        expect(fs.readdirSync(inRoot('.ai-office/positions'))).toEqual([]);
        expect(fs.readFileSync(inRoot('.ai-office/checks.yaml'), 'utf8')).toBe(
          'checks'
        );
      });

      it(`reads and lists no protected folder, ${by}`, () => {
        fs.writeFileSync(inRoot('door/config'), 'mine');
        const file = check('door/config');
        const folder = check('door');
        swap(inRoot('.git'));
        expect(() => readFileGuarded(root, file, policy)).toThrow(
          'Access denied'
        );
        expect(() => listFolderGuarded(root, folder, policy)).toThrow(
          'Access denied'
        );
      });
    }

    it('makes no folder outside', () => {
      const target = check('door/a/b/new.txt');
      swap(outside);
      expect(() => writeFileGuarded(root, target, 'new')).toThrow(
        'Access denied'
      );
      expect(fs.readdirSync(outside)).toEqual(['keep.txt']);
    });

    it('leaves a file outside as it is', () => {
      const target = check('door/keep.txt');
      beforeOpening('keep.txt', () => swap(outside));
      // It goes on in the folder that it had opened
      writeFileGuarded(root, target, 'mine', { policy: {} });
      expect(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8')).toBe(
        'keep'
      );
      expect(fs.readFileSync(inRoot('aside/keep.txt'), 'utf8')).toBe('mine');
    });

    it('judges a file where it is once it is open', () => {
      const moved = path.join(outside, 'door');
      const move = () => fs.renameSync(inRoot('door'), moved);
      const back = () => fs.renameSync(moved, inRoot('door'));

      fs.writeFileSync(inRoot('door/old.txt'), 'old');
      const old = check('door/old.txt');
      beforeOpening('old.txt', move);
      expect(() => writeFileGuarded(root, old, 'changed')).toThrow(
        'resolves outside'
      );
      back();
      beforeOpening('old.txt', move);
      expect(() => readFileGuarded(root, old, undefined)).toThrow(
        'resolves outside'
      );
      back();
      const added = check('door/new.txt');
      beforeOpening('new.txt', move);
      expect(() => writeFileGuarded(root, added, 'new')).toThrow(
        'resolves outside'
      );
      // Only what the call made itself is removed
      expect(fs.readdirSync(moved)).toEqual(['old.txt']);
      expect(fs.readFileSync(path.join(moved, 'old.txt'), 'utf8')).toBe('old');
    });

    it('judges a real folder that was moved by the policy, too', () => {
      fs.writeFileSync(inRoot('door/a.txt'), 'old');
      const target = check('door/a.txt');
      const move = () => fs.renameSync(inRoot('door'), inRoot('secret'));
      const policy = { forbiddenPaths: ['secret/'] };
      beforeOpening('a.txt', move);
      expect(() => readFileGuarded(root, target, policy)).toThrow('forbidden');
      fs.renameSync(inRoot('secret'), inRoot('door'));
      beforeOpening('a.txt', move);
      expect(() =>
        writeFileGuarded(root, target, 'changed', { policy })
      ).toThrow('forbidden');
      expect(fs.readFileSync(inRoot('secret/a.txt'), 'utf8')).toBe('old');
    });

    it('goes through links inside the project that were there', () => {
      fs.symlinkSync('door', inRoot('to-folder'));
      const inFolder = resolveInside(root, 'to-folder/deep/a.txt', {
        policy: {},
      });
      writeFileGuarded(root, inFolder, 'one', { policy: {} });
      fs.symlinkSync('door/deep/a.txt', inRoot('to-file'));
      const file = resolveInside(root, 'to-file', { policy: {} });
      writeFileGuarded(root, file, ' two', { append: true, policy: {} });
      expect(fs.readFileSync(inRoot('door/deep/a.txt'), 'utf8')).toBe(
        'one two'
      );
      expect(readFileGuarded(root, file, {})).toBe('one two');
      const folder = resolveInside(root, 'to-folder', { policy: {} });
      expect(listFolderGuarded(root, folder, {})).toEqual(['deep']);
    });
  }
);
