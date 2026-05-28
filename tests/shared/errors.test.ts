import { describe, it, expect } from 'vitest';
import { 
  AIOfficeError, 
  ConfigurationError, 
  ValidationError, 
  DatabaseError, 
  BackendError 
} from '../../src/shared/errors';

describe('Errors', () => {
  it('AIOfficeError should have correct name and message', () => {
    const error = new AIOfficeError('base error');
    expect(error.message).toBe('base error');
    expect(error.name).toBe('AIOfficeError');
    expect(error).toBeInstanceOf(Error);
  });

  it('ConfigurationError should have correct name', () => {
    const error = new ConfigurationError('config error');
    expect(error.message).toBe('config error');
    expect(error.name).toBe('ConfigurationError');
    expect(error).toBeInstanceOf(AIOfficeError);
  });

  it('ValidationError should have correct name', () => {
    const error = new ValidationError('test_field', 'validation error');
    expect(error.name).toBe('ValidationError');
    expect(error).toBeInstanceOf(AIOfficeError);
  });

  it('DatabaseError should have correct name', () => {
    const error = new DatabaseError('db error');
    expect(error.name).toBe('DatabaseError');
    expect(error).toBeInstanceOf(AIOfficeError);
  });

  it('BackendError should have correct name', () => {
    const error = new BackendError('ollama', 'backend error');
    expect(error.name).toBe('BackendError');
    expect(error).toBeInstanceOf(AIOfficeError);
  });
});
