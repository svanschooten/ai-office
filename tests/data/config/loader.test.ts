import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import * as yaml from 'yaml';
import * as loader from '../../../src/data/config/loader';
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
vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
}));

const mockFs = fs as unknown as {
  existsSync: ReturnType<typeof vi.fn>;
  readFileSync: ReturnType<typeof vi.fn>;
};

// Mock yaml module
vi.mock('yaml', () => ({
  parse: vi.fn(),
}));

const mockYaml = yaml as unknown as {
  parse: ReturnType<typeof vi.fn>;
};

describe('Configuration Loader', () => {
  const mockFilePath = '/mock/config.yaml';
  
  beforeEach(() => {
    vi.clearAllMocks();
  });
  
  describe('loadConfig', () => {
    it('should load and validate a configuration file', () => {
      const mockFileContent = 'id: test\nname: Test Config\nsystem_prompt: "This is a very long system prompt that satisfies the 50 characters requirement."';
      const mockParsedContent = { 
        id: 'test', 
        name: 'Test Config',
        system_prompt: 'This is a very long system prompt that satisfies the 50 characters requirement.'
      };
      const mockSchema = PositionSchema; // Using PositionSchema for testing
      
      mockFs.existsSync.mockReturnValue(true);
      mockFs.readFileSync.mockReturnValue(mockFileContent);
      mockYaml.parse.mockReturnValue(mockParsedContent);
      
      const result = loader.loadConfig(mockFilePath, mockSchema);
      
      expect(mockFs.existsSync).toHaveBeenCalledWith(mockFilePath);
      expect(mockFs.readFileSync).toHaveBeenCalledWith(mockFilePath, 'utf8');
      expect(mockYaml.parse).toHaveBeenCalledWith(mockFileContent);
      expect(result).toMatchObject(mockParsedContent);
    });
    
    it('should throw ConfigurationError if file does not exist', () => {
      mockFs.existsSync.mockReturnValue(false);
      
      expect(() => loader.loadConfig(mockFilePath, PositionSchema))
        .toThrow(ConfigurationError);
    });
    
    it('should throw ConfigurationError if validation fails', () => {
      const mockFileContent = 'id: test';
      const mockParsedContent = { id: 'test' }; // Missing required fields
      
      mockFs.existsSync.mockReturnValue(true);
      mockFs.readFileSync.mockReturnValue(mockFileContent);
      mockYaml.parse.mockReturnValue(mockParsedContent);
      
      expect(() => loader.loadConfig(mockFilePath, PositionSchema))
        .toThrow(ConfigurationError);
    });
  });
  
  describe('Specific loaders', () => {
    beforeEach(() => {
      mockFs.existsSync.mockReturnValue(true);
      mockFs.readFileSync.mockReturnValue('mock content');
    });
    
    it('should load position config', () => {
      const mockPosition = {
        id: 'coder',
        name: 'Coder',
        system_prompt: 'You are a coder helper that provides clean code and efficient solutions.'
      };
      mockYaml.parse.mockReturnValue(mockPosition);
      
      const result = loader.loadPositionConfig(mockFilePath);
      expect(result.id).toBe('coder');
    });
    
    it('should load CEO config', () => {
      const mockCEO = {
        id: 'ceo',
        name: 'CEO',
        backend: 'openai',
        model: 'gpt-4',
        system_prompt: 'You are the CEO and this prompt is long enough to pass validation.'
      };
      mockYaml.parse.mockReturnValue(mockCEO);
      
      const result = loader.loadCEOConfig(mockFilePath);
      expect(result.id).toBe('ceo');
    });

    it('should throw ConfigurationError if CEO config is missing essential fields', () => {
      const mockCEO = {
        id: 'ceo',
        name: 'CEO'
        // Missing backend, model, system_prompt
      };
      mockYaml.parse.mockReturnValue(mockCEO);
      
      expect(() => loader.loadCEOConfig(mockFilePath))
        .toThrow(ConfigurationError);
    });

    it('should ensure CEO config exists in positions directory', () => {
      const mockCEO = {
        id: 'ceo',
        name: 'CEO',
        backend: 'openai',
        model: 'gpt-4',
        system_prompt: 'You are the CEO and this prompt is long enough to pass validation.'
      };
      mockFs.existsSync.mockReturnValue(true);
      mockYaml.parse.mockReturnValue(mockCEO);
      
      const result = loader.ensureCEOConfig('/mock/positions');
      expect(result.id).toBe('ceo');
    });
    
    it('should load worker config', () => {
      const mockWorker = {
        id: 'worker-test-1',
        name: 'Test Worker',
        position: 'coder',
        backend: 'openai',
        model: 'gpt-4',
        spawned_by: 'ceo',
        spawned_at: new Date().toISOString(),
        status: 'active'
      };
      mockYaml.parse.mockReturnValue(mockWorker);
      
      const result = loader.loadWorkerConfig(mockFilePath);
      expect(result.id).toBe('worker-test-1');
    });
    
    it('should load team config', () => {
      const mockTeam = {
        id: 'team-test',
        project: 'test project',
        status: 'forming',
        created_at: new Date().toISOString(),
        members: [{ worker_id: 'w1', position: 'coder', role: 'developer' }],
        plan: { version: 1, created_at: new Date().toISOString(), phases: [] }
      };
      mockYaml.parse.mockReturnValue(mockTeam);
      
      const result = loader.loadTeamConfig(mockFilePath);
      expect(result.id).toBe('team-test');
    });
    
    it('should load backends config', () => {
      const mockBackends = {
        backends: {
          'openai': { type: 'openai' }
        }
      };
      mockYaml.parse.mockReturnValue(mockBackends);
      
      const result = loader.loadBackendsConfig(mockFilePath);
      expect(result.backends['openai']).toBeDefined();
    });
    
    it('should load global config', () => {
      const mockGlobal = {
        data_directory: '/tmp/ai-office'
      };
      mockYaml.parse.mockReturnValue(mockGlobal);
      
      const result = loader.loadGlobalConfig(mockFilePath);
      expect(result.data_directory).toBe('/tmp/ai-office');
    });
  });
});
