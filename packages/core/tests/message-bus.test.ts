import { describe, it, expect, vi } from 'vitest';
import { DefaultMessageBus, Message } from '../../src/core/message-bus';

describe('MessageBus', () => {
  it('should deliver a message to a registered endpoint', async () => {
    const bus = new DefaultMessageBus();
    const endpoint = vi.fn().mockResolvedValue(undefined);

    bus.register('worker:alice', endpoint);

    const message: Message = {
      id: '1',
      from: 'user',
      to: 'worker:alice',
      intent: 'request',
      subject: 'Hello',
      markdown: 'Hi Alice!',
      createdAt: new Date().toISOString(),
    };

    await bus.publish(message);

    expect(endpoint).toHaveBeenCalledWith(message);
  });

  it('should warn and not throw when publishing to an unregistered address', async () => {
    const bus = new DefaultMessageBus();

    const message: Message = {
      id: '1',
      from: 'user',
      to: 'worker:bob',
      intent: 'request',
      subject: 'Hello',
      markdown: 'Hi Bob!',
      createdAt: new Date().toISOString(),
    };

    await expect(bus.publish(message)).resolves.not.toThrow();
  });

  it('should allow unregistering an endpoint', async () => {
    const bus = new DefaultMessageBus();
    const endpoint = vi.fn().mockResolvedValue(undefined);

    bus.register('worker:alice', endpoint);
    bus.unregister('worker:alice');

    const message: Message = {
      id: '1',
      from: 'user',
      to: 'worker:alice',
      intent: 'request',
      subject: 'Hello',
      markdown: 'Hi Alice!',
      createdAt: new Date().toISOString(),
    };

    await bus.publish(message);

    expect(endpoint).not.toHaveBeenCalled();
  });

  it('should deliver a message to multiple registered endpoints', async () => {
    const bus = new DefaultMessageBus();
    const endpoint1 = vi.fn().mockResolvedValue(undefined);
    const endpoint2 = vi.fn().mockResolvedValue(undefined);

    bus.register('project:weather-app', endpoint1);
    bus.register('project:weather-app', endpoint2);

    const message: Message = {
      id: '1',
      from: 'user',
      to: 'project:weather-app',
      intent: 'notification',
      subject: 'Build Status',
      markdown: 'Build succeeded',
      createdAt: new Date().toISOString(),
    };

    await bus.publish(message);

    expect(endpoint1).toHaveBeenCalledWith(message);
    expect(endpoint2).toHaveBeenCalledWith(message);
  });

  it('should allow unregistering a specific endpoint', async () => {
    const bus = new DefaultMessageBus();
    const endpoint1 = vi.fn().mockResolvedValue(undefined);
    const endpoint2 = vi.fn().mockResolvedValue(undefined);

    bus.register('project:backend' as any, endpoint1);
    bus.register('project:backend' as any, endpoint2);

    bus.unregister('project:backend' as any, endpoint1);

    const message: Message = {
      id: '1',
      from: 'ceo',
      to: 'project:backend' as any,
      intent: 'delegate',
      subject: 'New Task',
      markdown: 'Fix bug #123',
      createdAt: new Date().toISOString(),
    };

    await bus.publish(message);

    expect(endpoint1).not.toHaveBeenCalled();
    expect(endpoint2).toHaveBeenCalledWith(message);
  });

  it('should not throw and should deliver to other endpoints when one endpoint fails', async () => {
    const bus = new DefaultMessageBus();
    const error = new Error('Delivery failed');
    const failingEndpoint = vi.fn().mockRejectedValue(error);
    const successEndpoint = vi.fn().mockResolvedValue(undefined);

    bus.register('project:weather-app', failingEndpoint);
    bus.register('project:weather-app', successEndpoint);

    const message: Message = {
      id: '1',
      from: 'user',
      to: 'project:weather-app',
      intent: 'request',
      subject: 'Hello',
      markdown: 'Hi!',
      createdAt: new Date().toISOString(),
    };

    await expect(bus.publish(message)).resolves.not.toThrow();
    expect(successEndpoint).toHaveBeenCalledWith(message);
  });

  it('should deliver messages asynchronously and not wait for endpoints', async () => {
    const bus = new DefaultMessageBus();
    let handlerFinished = false;
    const slowEndpoint = vi.fn().mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
      handlerFinished = true;
    });

    bus.register('worker:alice', slowEndpoint);

    const message: Message = {
      id: '1',
      from: 'user',
      to: 'worker:alice',
      intent: 'request',
      subject: 'Hello',
      markdown: 'Hi Alice!',
      createdAt: new Date().toISOString(),
    };

    await bus.publish(message);

    // publish should have finished before the endpoint handler
    expect(handlerFinished).toBe(false);

    // Wait for the handler to actually finish to avoid leaking promises
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(handlerFinished).toBe(true);
  });

  it('should support project-based addressing', async () => {
    const bus = new DefaultMessageBus();
    const endpoint = vi.fn().mockResolvedValue(undefined);

    bus.register('project:researcher' as any, endpoint);

    const message: Message = {
      id: '1',
      from: 'worker:alice' as any,
      to: 'project:researcher' as any,
      intent: 'request',
      subject: 'Hello',
      markdown: 'Hi Researcher!',
      createdAt: new Date().toISOString(),
    };

    await bus.publish(message);

    expect(endpoint).toHaveBeenCalledWith(message);
  });
});

describe('DefaultMessageBus events', () => {
  const message = {
    id: 'm1',
    from: 'ceo' as const,
    to: 'project:p1' as const,
    intent: 'inform' as const,
    subject: 'Hello',
    markdown: 'Hi',
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  const recorder = () => {
    const emitted: any[] = [];
    return {
      emitted,
      sink: {
        emit: (e: any) => {
          emitted.push(e);
          return Promise.resolve();
        },
      },
    };
  };

  it('records sent and delivered, scoped to the project', async () => {
    const { emitted, sink } = recorder();
    const bus = new DefaultMessageBus(sink);
    bus.register('project:p1', async () => {});
    await bus.publish(message);
    await vi.waitFor(() => expect(emitted).toHaveLength(2));
    expect(emitted.map(e => e.type)).toEqual([
      'message.sent',
      'message.delivered',
    ]);
    expect(emitted[0]).toMatchObject({
      actor: 'ceo',
      projectId: 'p1',
      data: { messageId: 'm1', to: 'project:p1', subject: 'Hello' },
    });
  });

  it('records a failure when nobody listens or the handler throws', async () => {
    const { emitted, sink } = recorder();
    const bus = new DefaultMessageBus(sink);
    await bus.publish({ ...message, to: 'worker:nobody' });
    expect(emitted[0]).toMatchObject({
      type: 'message.failed',
      data: { reason: 'no recipient registered' },
    });

    bus.register('ceo', async () => {
      throw new Error('handler broke');
    });
    await bus.publish({ ...message, to: 'ceo' });
    await vi.waitFor(() =>
      expect(emitted.at(-1)).toMatchObject({
        type: 'message.failed',
        data: { reason: 'handler broke' },
      })
    );
  });
});
