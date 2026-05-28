import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BackendRegistry } from '../../../src/orchestration/backends/registry';
import { BackendError, NotFoundError } from '../../../src/shared/errors';

describe('BackendRegistry', () => {
  let registry: BackendRegistry;

  beforeEach(() => {
    registry = new BackendRegistry();
    vi.stubGlobal('fetch', vi.fn());
  });

  it('should register and retrieve backends', () => {
    const config = { type: 'ollama' as const, url: 'http://localhost:11434' };
    registry.register('test-ollama', config);

    expect(registry.getBackend('test-ollama')).toEqual(config);
    expect(registry.listBackends()).toContain('test-ollama');
  });

  it('should throw NotFoundError for unregistered backends', () => {
    expect(() => registry.getBackend('non-existent')).toThrow(NotFoundError);
  });

  describe('discoverModels', () => {
    it('should discover Ollama models', async () => {
      registry.register('ollama', {
        type: 'ollama',
        url: 'http://localhost:11434',
      });

      const mockResponse = {
        ok: true,
        json: async () => ({
          models: [
            { name: 'llama3:latest', details: { parameter_size: '8B' } },
            { name: 'mistral:latest', details: { parameter_size: '7B' } },
          ],
        }),
      };

      vi.mocked(fetch).mockResolvedValue(mockResponse as any);

      const models = await registry.discoverModels('ollama');

      expect(models).toHaveLength(2);
      expect(models[0].id).toBe('llama3:latest');
      expect(models[0].provider).toBe('ollama');
      expect(models[0].description).toBe('Size: 8B');
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:11434/api/tags',
        expect.anything()
      );
    });

    it('should discover OpenAI models', async () => {
      registry.register('openai', { type: 'openai', api_key: 'test-key' });

      const mockResponse = {
        ok: true,
        json: async () => ({
          data: [{ id: 'gpt-4' }, { id: 'gpt-3.5-turbo' }],
        }),
      };

      vi.mocked(fetch).mockResolvedValue(mockResponse as any);

      const models = await registry.discoverModels('openai');

      expect(models).toHaveLength(2);
      expect(models[0].id).toBe('gpt-4');
      expect(models[0].provider).toBe('openai');
      expect(fetch).toHaveBeenCalledWith(
        'https://api.openai.com/v1/models',
        expect.objectContaining({
          headers: { Authorization: 'Bearer test-key' },
        })
      );
    });

    it('should discover Anthropic models', async () => {
      registry.register('anthropic', {
        type: 'anthropic',
        api_key: 'test-key',
      });

      const mockResponse = {
        ok: true,
        json: async () => ({
          data: [
            { id: 'claude-3-5-sonnet', display_name: 'Claude 3.5 Sonnet' },
          ],
        }),
      };

      vi.mocked(fetch).mockResolvedValue(mockResponse as any);

      const models = await registry.discoverModels('anthropic');

      expect(models).toHaveLength(1);
      expect(models[0].id).toBe('claude-3-5-sonnet');
      expect(models[0].provider).toBe('anthropic');
      expect(fetch).toHaveBeenCalledWith(
        'https://api.anthropic.com/v1/models',
        expect.objectContaining({
          headers: expect.objectContaining({ 'x-api-key': 'test-key' }),
        })
      );
    });

    it('should throw BackendError when fetch fails', async () => {
      registry.register('ollama', { type: 'ollama' });

      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        statusText: 'Internal Server Error',
      } as any);

      const promise = registry.discoverModels('ollama');
      await expect(promise).rejects.toThrow(BackendError);
      await expect(promise).rejects.toThrow(/Internal Server Error/);
    });

    it('should provide helpful message for connection refusal', async () => {
      registry.register('ollama', {
        type: 'ollama',
        url: 'http://localhost:11434',
      });

      const error = new Error('fetch failed');
      (error as any).cause = { code: 'ECONNREFUSED' };
      vi.mocked(fetch).mockRejectedValue(error);

      const promise = registry.discoverModels('ollama');
      await expect(promise).rejects.toThrow(BackendError);
      await expect(promise).rejects.toThrow(
        /Please ensure the service is running/
      );
    });

    it('should throw BackendError for OpenAI without API key', async () => {
      registry.register('openai', { type: 'openai' });
      await expect(registry.discoverModels('openai')).rejects.toThrow(
        /API key is required/
      );
    });

    it('should throw BackendError for Anthropic without API key', async () => {
      registry.register('anthropic', { type: 'anthropic' });
      await expect(registry.discoverModels('anthropic')).rejects.toThrow(
        /API key is required/
      );
    });

    it('should handle timeout errors', async () => {
      registry.register('ollama', { type: 'ollama' });
      const error = new Error('The operation was aborted due to timeout');
      error.name = 'TimeoutError';
      vi.mocked(fetch).mockRejectedValue(error);

      await expect(registry.discoverModels('ollama')).rejects.toThrow(
        /timed out/
      );
    });

    it('should handle authentication failure for OpenAI (401)', async () => {
      registry.register('openai', { type: 'openai', api_key: 'invalid' });
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
      } as any);

      await expect(registry.discoverModels('openai')).rejects.toThrow(
        /Authentication failed/
      );
    });

    it('should handle unsupported backend types', async () => {
      // Use any to force invalid type
      registry.register('invalid' as any, { type: 'unsupported' as any });
      await expect(registry.discoverModels('invalid' as any)).rejects.toThrow(
        /Unsupported backend type/
      );
    });
  });
});
