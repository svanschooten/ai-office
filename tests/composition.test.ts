import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { loadOfficeConfig, OfficeConfig } from '../src/config';
import { createOffice } from '../src/composition';
import { OfficeDatabase } from '../src/store/office-database';
import { ExecutionService } from '../src/runtime/execution/service';
import { stubEmbedder } from './helpers/office';

describe('createOffice', () => {
  let home: string;
  let config: OfficeConfig;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-compose-'));
    fs.rmSync(home, { recursive: true });
    config = loadOfficeConfig({ home, env: {} });
    // Any free port; the config itself only accepts 1-65535
    config.server.port = 0;
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  const build = () =>
    createOffice(config, {
      database: new OfficeDatabase(':memory:'),
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as any),
    });

  it('builds a working office from the config alone', async () => {
    const app = build();
    await app.start();
    try {
      expect(app.ceo.getStatus().isActive).toBe(true);
      const server = (app.api as any).server;
      if (!server.listening) {
        await new Promise(r => server.once('listening', r));
      }
      const address = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${address.port}/health`);
      expect(res.status).toBe(200);
    } finally {
      await app.stop();
    }
    expect(app.ceo.getStatus().isActive).toBe(false);
  });

  it('builds independent offices: no shared singletons', () => {
    const a = build();
    const b = build();
    expect(a.ceo).not.toBe(b.ceo);
    expect(a.office).not.toBe(b.office);
    expect(a.office.getMessageBus()).not.toBe(b.office.getMessageBus());
  });

  it('delivers messages to the user inbox', async () => {
    const app = build();
    await app.office.initialize();
    await app.office.getMessageBus().publish({
      id: 'm1',
      from: 'ceo',
      to: 'user',
      intent: 'inform',
      subject: 'Hello',
      markdown: 'Hi',
      createdAt: new Date().toISOString(),
    } as any);
    const inbox = await app.office.getDatabase().getInbox();
    expect(inbox.map(m => m.id)).toContain('m1');
    await app.office.close();
  });
});
