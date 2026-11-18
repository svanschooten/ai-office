import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CEOWorker } from '../../../src/orchestration/ceo/agent';
import { Office } from '../../../src/orchestration/office';
import { DefaultMessageBus } from '../../../src/shared/message-bus';
import * as loader from '../../../src/data/config/loader';

describe('CEOWorker Dismiss', () => {
  let office: Office;
  let agent: CEOWorker;
  let messageBus: DefaultMessageBus;
  let tmpDir: string;
  let testDbPath: string;

  beforeEach(async () => {
    CEOWorker.resetInstance();
    vi.spyOn(loader, 'loadBackendsConfig').mockReturnValue({
      backends: {
        openai: {
          type: 'openai',
          url: 'https://api.openai.com/v1',
        } as any,
      },
    });
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-dismiss-'));
    testDbPath = path.join(tmpDir, 'office.db');

    office = new Office(tmpDir, testDbPath);
    await office.initialize();
    messageBus = new DefaultMessageBus();
    office.setMessageBus(messageBus);

    agent = CEOWorker.getInstance(
      office,
      {
        id: 'ceo',
        name: 'CEO',
        backend: 'openai',
        model: 'gpt-4',
        system_prompt:
          'You are the CEO of AI.Office. Your goal is to manage projects and teams. You should be professional and efficient. {{user_prompt_extension}}',
      },
      {
        backbones: {
          openai: {
            type: 'openai',
            url: 'https://api.openai.com/v1',
          },
        },
        positions_directory: 'positions',
        data_directory: '.ai-office',
        logging: { level: 'info' },
      } as any,
      'positions',
      messageBus
    );
    office.setCEO(agent);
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
    let inbox = await agent.listInbox();
    expect(inbox.find(i => i.id === msgId)).toBeDefined();

    // Dismiss it
    await (agent as any).dismissInboxItem(msgId);

    // Verify it is gone from the inbox
    inbox = await agent.listInbox();
    expect(inbox.find(i => i.id === msgId)).toBeUndefined();

    // Verify status in DB is completed
    const dbMsg = (await office.getDatabase().getInbox()).find(
      m => m.id === msgId
    );
    expect(dbMsg?.status).toBe('completed');
  });

  it('should dismiss a question from the questions table', async () => {
    const qId = 'q-to-dismiss';
    await office.getDatabase().addQuestion({
      id: qId,
      senderId: 'worker:worker-1',
      senderName: 'Worker 1',
      text: 'Need help!',
    });

    // Verify it is in the inbox
    let inbox = await agent.listInbox();
    expect(inbox.find(i => i.id === qId)).toBeDefined();

    // Dismiss it
    await (agent as any).dismissInboxItem(qId);

    // Verify it is gone from the inbox
    inbox = await agent.listInbox();
    expect(inbox.find(i => i.id === qId)).toBeUndefined();

    // Verify it is deleted from questions table
    const questions = await office.getDatabase().getQuestions();
    expect(questions.find(q => q.id === qId)).toBeUndefined();
  });

  it('should throw error for non-existent message', async () => {
    await expect(
      (agent as any).dismissInboxItem('non-existent')
    ).rejects.toThrow('Message non-existent not found in inbox');
  });
});
