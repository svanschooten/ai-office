import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventBus } from '../../src/shared/event-bus';
import { Logger } from '../../src/shared/logger';

describe('EventBus', () => {
  let eventBus: EventBus;

  beforeEach(() => {
    // Since it's a singleton, we need to clear it for tests
    eventBus = EventBus.getInstance();
    eventBus.clearAll();
  });

  it('should be a singleton', () => {
    const instance1 = EventBus.getInstance();
    const instance2 = EventBus.getInstance();
    expect(instance1).toBe(instance2);
  });

  it('should subscribe and publish events', async () => {
    const handler = vi.fn();
    const eventType = 'test-event';
    const payload = { foo: 'bar' };
    const sender = 'test-sender';

    eventBus.subscribe(eventType, handler);
    await eventBus.publish({ type: eventType, sender, payload });

    expect(handler).toHaveBeenCalledTimes(1);
    const receivedEvent = handler.mock.calls[0][0];
    expect(receivedEvent.type).toBe(eventType);
    expect(receivedEvent.sender).toBe(sender);
    expect(receivedEvent.payload).toBe(payload);
    expect(receivedEvent.timestamp).toBeDefined();
  });

  it('should unsubscribe from events', async () => {
    const handler = vi.fn();
    const eventType = 'test-event';

    eventBus.subscribe(eventType, handler);
    eventBus.unsubscribe(eventType, handler);
    await eventBus.publish({ type: eventType, sender: 'test', payload: {} });

    expect(handler).not.toHaveBeenCalled();
  });

  it('should handle multiple subscribers', async () => {
    const handler1 = vi.fn();
    const handler2 = vi.fn();
    const eventType = 'test-event';

    eventBus.subscribe(eventType, handler1);
    eventBus.subscribe(eventType, handler2);
    await eventBus.publish({ type: eventType, sender: 'test', payload: {} });

    expect(handler1).toHaveBeenCalledTimes(1);
    expect(handler2).toHaveBeenCalledTimes(1);
  });

  it('should handle errors in handlers and continue', async () => {
    const errorLogger = vi.spyOn(Logger, 'error').mockImplementation(() => {});
    const handler1 = vi.fn().mockImplementation(() => { throw new Error('Test error'); });
    const handler2 = vi.fn();
    const eventType = 'test-event';

    eventBus.subscribe(eventType, handler1);
    eventBus.subscribe(eventType, handler2);
    
    await eventBus.publish({ type: eventType, sender: 'test', payload: {} });

    expect(handler1).toHaveBeenCalled();
    expect(handler2).toHaveBeenCalled();
    expect(errorLogger).toHaveBeenCalledWith(
        expect.stringContaining('Error in event handler for test-event'),
        expect.objectContaining({ error: 'Test error' })
    );
    
    errorLogger.mockRestore();
  });

  it('should handle async errors in handlers and continue', async () => {
    const errorLogger = vi.spyOn(Logger, 'error').mockImplementation(() => {});
    const handler1 = async () => { 
        await new Promise(resolve => setTimeout(resolve, 10));
        throw new Error('Async error'); 
    };
    const handler2 = vi.fn();
    const eventType = 'test-event';

    eventBus.subscribe(eventType, handler1);
    eventBus.subscribe(eventType, handler2);
    
    await eventBus.publish({ type: eventType, sender: 'test', payload: {} });

    expect(handler2).toHaveBeenCalled();
    expect(errorLogger).toHaveBeenCalledWith(
        expect.stringContaining('Error in event handler for test-event'),
        expect.objectContaining({ error: 'Async error' })
    );
    
    errorLogger.mockRestore();
  });

  it('should support async handlers', async () => {
    let completed = false;
    const handler = async () => {
      await new Promise(resolve => setTimeout(resolve, 10));
      completed = true;
    };
    
    eventBus.subscribe('async-event', handler);
    await eventBus.publish({ type: 'async-event', sender: 'test', payload: {} });
    
    expect(completed).toBe(true);
  });
});
