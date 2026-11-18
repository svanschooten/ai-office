import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { WorkerDatabase } from '../../../src/data/database/connection';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

describe('WorkerDatabase', () => {
  const testDbDir = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), 'ai-office-db-')
  );
  const dbPath = path.join(testDbDir, 'test-worker.db');
  let db: WorkerDatabase;

  beforeEach(() => {
    if (fs.existsSync(testDbDir)) {
      fs.rmSync(testDbDir, { recursive: true, force: true });
    }
    db = new WorkerDatabase(dbPath);
  });

  afterEach(async () => {
    await db.close();
    if (fs.existsSync(testDbDir)) {
      fs.rmSync(testDbDir, { recursive: true, force: true });
    }
  });

  it('should create database directory if it does not exist', () => {
    expect(fs.existsSync(testDbDir)).toBe(true);
  });

  it('should initialize schema without errors', async () => {
    await expect(db.initializeSchema()).resolves.not.toThrow();

    const client = db.getClient();

    // Check if tables exist
    const tables = await client.execute(
      "SELECT name FROM sqlite_master WHERE type='table'"
    );
    const tableNames = tables.rows.map(row => row.name);

    expect(tableNames).toContain('worker_state');
    expect(tableNames).toContain('conversation_history');
    expect(tableNames).toContain('project_queue');
    expect(tableNames).toContain('event_log');
  });

  it('should be able to close the connection', async () => {
    await expect(db.close()).resolves.not.toThrow();
  });

  describe('Worker State', () => {
    beforeEach(async () => {
      await db.initializeSchema();
    });

    it('should insert and retrieve worker state', async () => {
      const workerId = 'test-worker';
      const state = {
        status: 'active' as const,
        currentProject: 'Running tests',
        awaitingInput: false,
      };

      await db.updateState(workerId, state);
      const retrieved = await db.getState(workerId);

      expect(retrieved).toMatchObject({
        id: workerId,
        status: 'active',
        currentProject: 'Running tests',
        awaitingInput: false,
      });
      expect(retrieved?.updatedAt).toBeDefined();
    });

    it('should update existing worker state', async () => {
      const workerId = 'test-worker';
      await db.updateState(workerId, {
        status: 'active',
        awaitingInput: false,
      });

      await db.updateState(workerId, {
        status: 'paused',
        awaitingInput: true,
        lastQuestion: 'Ready?',
      });
      const retrieved = await db.getState(workerId);

      expect(retrieved).toMatchObject({
        status: 'paused',
        awaitingInput: true,
        lastQuestion: 'Ready?',
      });
    });

    it('should return null for non-existent worker', async () => {
      const retrieved = await db.getState('non-existent');
      expect(retrieved).toBeNull();
    });
  });

  describe('Event Log', () => {
    beforeEach(async () => {
      await db.initializeSchema();
    });

    it('should log events and export them as JSON', async () => {
      await db.logEvent('test_event', { foo: 'bar' });
      await db.logEvent('another_event', { count: 1 });

      const json = await db.exportEventLog('json');
      const parsed = JSON.parse(json);

      expect(parsed).toHaveLength(2);
      expect(parsed[0].type).toBe('test_event');
      expect(parsed[0].payload).toEqual({ foo: 'bar' });
      expect(parsed[1].type).toBe('another_event');
    });

    it('should export event log as YAML', async () => {
      await db.logEvent('test_event', { foo: 'bar' });
      const yaml = await db.exportEventLog('yaml');
      expect(yaml).toContain('type: test_event');
      expect(yaml).toContain('foo: bar');
    });
  });

  describe('Conversation History', () => {
    beforeEach(async () => {
      await db.initializeSchema();
    });

    it('should add and retrieve messages', async () => {
      await db.addConversationMessage('user', 'Hello');
      await db.addConversationMessage('assistant', 'Hi there', { tokens: 10 });

      const history = await db.getConversationHistory();
      expect(history).toHaveLength(2);
      expect(history[0].role).toBe('user');
      expect(history[0].content).toBe('Hello');
      expect(history[1].role).toBe('assistant');
      expect(history[1].metadata).toEqual({ tokens: 10 });
    });
  });
});
