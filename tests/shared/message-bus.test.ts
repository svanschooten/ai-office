import { describe, it, expect, vi } from 'vitest';
import { DefaultMessageBus, Message } from '../../src/shared/message-bus';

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
      createdAt: new Date().toISOString()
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
      createdAt: new Date().toISOString()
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
      createdAt: new Date().toISOString()
    };

    await bus.publish(message);

    expect(endpoint).not.toHaveBeenCalled();
  });

  it('should throw and log when an endpoint fails', async () => {
    const bus = new DefaultMessageBus();
    const error = new Error('Delivery failed');
    const endpoint = vi.fn().mockRejectedValue(error);

    bus.register('worker:alice', endpoint);

    const message: Message = {
      id: '1',
      from: 'user',
      to: 'worker:alice',
      intent: 'request',
      subject: 'Hello',
      markdown: 'Hi Alice!',
      createdAt: new Date().toISOString()
    };

    await expect(bus.publish(message)).rejects.toThrow('Delivery failed');
  });
});
