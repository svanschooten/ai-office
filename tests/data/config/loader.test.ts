import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import * as yaml from 'yaml';
import {
  loadConfig,
  loadPositionConfig,
  loadCEOConfig,
  loadWorkerConfig,
  loadTeamConfig,
  loadBackendsConfig,
  loadGlobalConfig
} from '../../../src/data/config/loader';
import { ConfigurationError } from '../../../src/shared/errors';
import { 
  PositionSchema, 
  CEOPositionSchema, 
  WorkerSchema, 
  TeamSchema,
  BackendsConfigSchema,
  GlobalConfigSchema
} from '../../../src/data/config/schemas';

// Mock fs module
const mockFs = fs as unknown as {
  existsSync: ReturnType<typeof vi.fn>;
  readFileSync: ReturnType<typeof vi.fn>;
};

// Mock yaml module
vi.mock('yaml', () => {
  return {
    default: {
      parse: vi.fn()
    }
  };
});

const mockYaml = yaml.default as unknown as {
  parse: ReturnType<typeof vi.fn>;
};

describe('Configuration Loader', () => {
  const mockFilePath = '/mock/config.yaml';
  
  beforeEach(() => {
    vi.clearAllMocks();
  });
  
  describe('loadConfig', () => {
    it('should load and validate a configuration file', () => {
      const mockFileContent = 'id: test\nname: Test Config';
      const mockParsedContent = { id: 'test', name: 'Test Config' };
      const mockSchema = PositionSchema; // Using PositionSchema for testing
      
      mockFs.existsSync.mockReturnValue(true);
      mockFs.readFileSync.mockReturnValue(mockFileContent);
      mockYaml.parse.mockReturnValue(mockParsedContent);
      
      const result = loadConfig(mockFilePath, mockSchema);
      
      expect(mockFs.existsSync).toHaveBeenCalledWith(mockFilePath);
      expect(mockFs.readFileSync).toHaveBeenCalledWith(mockFilePath, 'utf8');
      expect(mockYaml.parse).toHaveBeenCalledWith(mockFileContent);
      expect(result).toEqual(mockParsedContent);
    });
    
    it('should throw ConfigurationError if file does not exist', () => {
      mockFs.existsSync.mockReturnValue(false);
      
      expect(() => loadConfig(mockFilePath, PositionSchema))
        .toThrow(ConfigurationError);
    });
    
    it('should throw ConfigurationError if validation fails', () => {
      const mockFileContent = 'id: test';
      const mockParsedContent = { id: 'test' }; // Missing required fields
      
      mockFs.existsSync.mockReturnValue(true);
      mockFs.readFileSync.mockReturnValue(mockFileContent);
      mockYaml.parse.mockReturnValue(mockParsedContent);
      
      expect(() => loadConfig(mockFilePath, PositionSchema))
        .toThrow(ConfigurationError);
    });
  });
  
  describe('Specific loaders', () => {
    beforeEach(() => {
      mockFs.existsSync.mockReturnValue(true);
      mockFs.readFileSync.mockReturnValue('mock content');
      mockYaml.parse.mockReturnValue({});
    });
    
    it('should load position config', () => {
      const spy = vi.spyOn(require('../../../src/data/config/loader'), 'loadConfig');
      
      loadPositionConfig(mockFilePath);
      
      expect(spy).toHaveBeenCalledWith(mockFilePath, PositionSchema);
    });
    
    it('should load CEO config', () => {
      const spy = vi.spyOn(require('../../../src/data/config/loader'), 'loadConfig');
      
      loadCEOConfig(mockFilePath);
      
      expect(spy).toHaveBeenCalledWith(mockFilePath, CEOPositionSchema);
    });
    
    it('should load worker config', () => {
      const spy = vi.spyOn(require('../../../src/data/config/loader'), 'loadConfig');
      
      loadWorkerConfig(mockFilePath);
      
      expect(spy).toHaveBeenCalledWith(mockFilePath, WorkerSchema);
    });
    
    it('should load team config', () => {
      const spy = vi.spyOn(require('../../../src/data/config/loader'), 'loadConfig');
      
      loadTeamConfig(mockFilePath);
      
      expect(spy).toHaveBeenCalledWith(mockFilePath, TeamSchema);
    });
    
    it('should load backends config', () => {
      const spy = vi.spyOn(require('../../../src/data/config/loader'), 'loadConfig');
      
      loadBackendsConfig(mockFilePath);
      
      expect(spy).toHaveBeenCalledWith(mockFilePath, BackendsConfigSchema);
    });
    
    it('should load global config', () => {
      const spy = vi.spyOn(require('../../../src/data/config/loader'), 'loadConfig');
      
      loadGlobalConfig(mockFilePath);
      
      expect(spy).toHaveBeenCalledWith(mockFilePath, GlobalConfigSchema);
    });
  });
});
