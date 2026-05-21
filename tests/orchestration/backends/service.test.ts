import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ModelService } from '../../../src/orchestration/backends/service';
import { BackendRegistry } from '../../../src/orchestration/backends/registry';
import * as loader from '../../../src/data/config/loader';
import { success, failure } from '../../../src/shared/types';

describe('ModelService', () => {
  let service: ModelService;
  let registry: BackendRegistry;

  beforeEach(() => {
    registry = new BackendRegistry();
    service = new ModelService(registry);
  });

  describe('initialize', () => {
    it('should load backends from config', () => {
      const mockConfig = {
        backends: {
          'test-backend': { type: 'ollama' as const, url: 'http://localhost' }
        }
      };
      
      vi.spyOn(loader, 'loadBackendsConfig').mockReturnValue(mockConfig as any);
      
      service.initialize('fake-path.yaml');
      
      expect(service.listBackends()).toContain('test-backend');
      expect(registry.getBackend('test-backend')).toEqual(mockConfig.backends['test-backend']);
    });
  });

  describe('discoverModels', () => {
    it('should return success result when discovery succeeds', async () => {
      const mockModels = [{ id: 'model-1', name: 'Model 1', provider: 'test' }];
      vi.spyOn(registry, 'discoverModels').mockResolvedValue(mockModels);
      registry.register('test', { type: 'ollama' });

      const result = await service.discoverModels('test');
      
      expect(result).toEqual(success(mockModels));
    });

    it('should return failure result when discovery fails', async () => {
      const error = new Error('Discovery failed');
      vi.spyOn(registry, 'discoverModels').mockRejectedValue(error);
      registry.register('test', { type: 'ollama' });

      const result = await service.discoverModels('test');
      
      expect(result).toEqual(failure(error));
    });
  });

  describe('discoverAllModels', () => {
    it('should discover models for all registered backends', async () => {
      registry.register('b1', { type: 'ollama' });
      registry.register('b2', { type: 'openai', api_key: 'key' });

      const m1 = [{ id: 'm1', name: 'M1', provider: 'b1' }];
      const m2 = [{ id: 'm2', name: 'M2', provider: 'b2' }];

      vi.spyOn(registry, 'discoverModels')
        .mockResolvedValueOnce(m1)
        .mockResolvedValueOnce(m2);

      const results = await service.discoverAllModels();
      
      expect(results.get('b1')).toEqual(success(m1));
      expect(results.get('b2')).toEqual(success(m2));
    });
  });
});
