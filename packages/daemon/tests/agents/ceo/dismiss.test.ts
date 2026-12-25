import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CEOWorker } from '../../../src/agents/ceo/agent';
import { Office } from '../../../src/agents/office';
import { DefaultMessageBus } from '@ai-office/core/message-bus';
import {
  createTestCEO,
  createTestOffice,
} from '../../../../../tests/helpers/office';

describe('CEOWorker Dismiss', () => {
  let office: Office;
  let agent: CEOWorker;
  let messageBus: DefaultMessageBus;
  let tmpDir: string;
  let testDbPath: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-dismiss-'));
    testDbPath = path.join(tmpDir, 'office.db');

    messageBus = new DefaultMessageBus();
    office = createTestOffice({ dbPath: testDbPath, messageBus });
    await office.initialize();

    agent = createTestCEO(office, {
      globalConfig: {
        data_directory: path.join(tmpDir, '.ai-office'),
        logging: { level: 'info' },
      } as any,
    });
    await agent.start();
  });

  afterEach(async () => {
    if ((agent as any)?.isActive) await agent.stop();
    await office?.close();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should dismiss a message from the bus inbox', async () => {
    const msgId = 'msg-to-dismiss';
    const message = {
      id: msgId,
      from: 'worker:worker-1',
      to: 'ceo',
      intent: 'request',
      subject: 'Question',
      markdown: 'What is the meaning of life?',
      createdAt: new Date().toISOString(),
    };

    // Handle incoming message to put it in the inbox
    await agent.handleIncomingMessage(message as any);

    // Verify it is in the inbox
    let inbox = await agent.inbox.listInbox();
    expect(inbox.find(i => i.id === msgId)).toBeDefined();

    // Dismiss it
    await agent.inbox.dismissInboxItem(msgId);

    // Verify it is gone from the inbox
    inbox = await agent.inbox.listInbox();
    expect(inbox.find(i => i.id === msgId)).toBeUndefined();

    // Verify status in DB says so
    const dbMsg = await office.getDatabase().messages.get(msgId);
    expect(dbMsg?.status).toBe('cancelled');
  });

  it('should dismiss a question waiting for the user', async () => {
    const qId = 'q-to-dismiss';
    await office.getDatabase().messages.insert(
      {
        id: qId,
        from: 'worker:worker-1',
        to: 'user',
        intent: 'request',
        subject: 'Question',
        markdown: 'Need help!',
        createdAt: new Date().toISOString(),
        metadata: { workerName: 'Worker 1' },
      },
      { status: 'awaiting_user' }
    );

    // Verify it is in the inbox
    let inbox = await agent.inbox.listInbox();
    expect(inbox.find(i => i.id === qId)).toBeDefined();

    // Dismiss it
    await agent.inbox.dismissInboxItem(qId);

    // Verify it is gone from the inbox
    inbox = await agent.inbox.listInbox();
    expect(inbox.find(i => i.id === qId)).toBeUndefined();

    // Verify it is closed in the store
    const stored = await office.getDatabase().messages.get(qId);
    expect(stored?.status).toBe('cancelled');
  });

  it("shows a worker's answer to the user under its name", async () => {
    await office.getDatabase().messages.insert({
      id: 'answer',
      from: 'worker:worker-1',
      to: 'user',
      intent: 'response',
      subject: 'Re: Which port?',
      markdown: '5310',
      createdAt: new Date().toISOString(),
      metadata: { workerName: 'Worker 1' },
    });
    const item = (await agent.inbox.listInbox()).find(i => i.id === 'answer');
    expect(item).toMatchObject({
      senderId: 'worker:worker-1',
      senderName: 'Worker 1',
    });
  });

  it('should throw error for non-existent message', async () => {
    await expect(agent.inbox.dismissInboxItem('non-existent')).rejects.toThrow(
      'Inbox item not found: non-existent'
    );
  });
});
