import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ServerConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import {
  forgetProposal,
  proposalFor,
  proposeServer,
  restoreServer,
  serverBefore,
} from '../../src/runtime/server-trial';

const server = (value: object = {}) => ServerConfigSchema.parse(value);

describe('new server settings', () => {
  let home: string;
  let file: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-trial-'));
    file = path.join(home, 'config.yaml');
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const propose = (was: object | undefined, next: object, running = was) =>
    proposeServer(home, {
      running: server(running),
      was: server(was),
      written: was,
      next: server(next),
    });

  it('come back out of the file with the rest of it kept', () => {
    propose({ port: 5400 }, { port: 5500, tls: 'self-signed' });
    fs.writeFileSync(
      file,
      '# Mine\nserver:\n  port: 5500 # new\n  tls: self-signed\nmax_total_workers: 5 # few\n'
    );
    restoreServer(
      file,
      proposalFor(home, server({ port: 5500, tls: 'self-signed' }))!
    );
    expect(fs.readFileSync(file, 'utf8')).toBe(
      '# Mine\nserver:\n  port: 5400 # new\nmax_total_workers: 5 # few\n'
    );
  });

  it('leave no server in a file that had none', () => {
    propose(undefined, { port: 5500 });
    fs.writeFileSync(file, 'server:\n  port: 5500\nmax_total_workers: 5\n');
    restoreServer(file, proposalFor(home, server({ port: 5500 }))!);
    expect(fs.readFileSync(file, 'utf8')).toBe('max_total_workers: 5\n');
  });

  it('are no trial, and stay, once the file says something else', () => {
    propose({ port: 5400 }, { port: 5500 });
    const proposal = proposalFor(home, server({ port: 5500 }))!;
    expect(proposalFor(home, server({ port: 5600 }))).toBeUndefined();
    fs.writeFileSync(file, 'server:\n  port: 5600\n');
    expect(restoreServer(file, proposal)).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe('server:\n  port: 5600\n');
  });

  it('go back to what ran, not to a change that never did', () => {
    propose({ port: 5400 }, { port: 5500 });
    proposeServer(home, {
      running: server({ port: 5400 }),
      was: server({ port: 5500 }),
      written: { port: 5500 },
      next: server({ port: 5600 }),
    });
    expect(serverBefore(proposalFor(home, server({ port: 5600 }))!).port).toBe(
      5400
    );

    // The file was edited by hand and not run yet
    forgetProposal(home);
    propose({ port: 5700 }, { port: 5800 }, { port: 5400 });
    expect(serverBefore(proposalFor(home, server({ port: 5800 }))!).port).toBe(
      5400
    );
  });

  it('are nothing to try when they are what runs', () => {
    propose({ port: 5400 }, { port: 5500 });
    propose({ port: 5500 }, { port: 5400 }, { port: 5400 });
    expect(proposalFor(home, server({ port: 5400 }))).toBeUndefined();
    expect(fs.existsSync(path.join(home, 'server-trial.json'))).toBe(false);
  });
});
