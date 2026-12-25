import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fs from 'fs';
import { NameAllocator } from '../src/names';
import { ConfigurationError } from '../src';

// Mock fs module
vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
}));

// Cast to unknown then to our mocked version to avoid TypeScript errors
const mockFs = fs as unknown as {
  existsSync: ReturnType<typeof vi.fn>;
  readFileSync: ReturnType<typeof vi.fn>;
};

describe('NameAllocator', () => {
  const testNamesPath = '/mock/path/names.txt';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should load names from a file', () => {
    const testNames = 'Alice\nBob\nCharlie\nDiana\nEve';
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(testNames);

    const allocator = new NameAllocator(testNamesPath);

    expect(allocator.getTotalNames()).toBe(5);
    expect(allocator.getAllocatedCount()).toBe(0);
  });

  it('should throw an error if names file does not exist', () => {
    mockFs.existsSync.mockReturnValue(false);

    expect(() => new NameAllocator(testNamesPath)).toThrow(ConfigurationError);
  });

  it('should throw an error if names file is empty', () => {
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue('');

    expect(() => new NameAllocator(testNamesPath)).toThrow(ConfigurationError);
  });

  it('should allocate names sequentially from the list', () => {
    const testNames = 'Alice\nBob\nCharlie';
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(testNames);

    const allocator = new NameAllocator(testNamesPath);

    expect(allocator.allocate()).toBe('Alice');
    expect(allocator.allocate()).toBe('Bob');
    expect(allocator.allocate()).toBe('Charlie');
    expect(allocator.getAllocatedCount()).toBe(3);
  });

  it('should generate fallback names with numerical suffix when list is exhausted', () => {
    const testNames = 'Alice\nBob';
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(testNames);

    const allocator = new NameAllocator(testNamesPath);

    allocator.allocate(); // Alice
    allocator.allocate(); // Bob

    expect(allocator.allocate()).toBe('Worker-1');
    expect(allocator.allocate()).toBe('Worker-2');
    expect(allocator.getAllocatedCount()).toBe(4);
  });

  it('should generate fallback names with random suffix when specified', () => {
    const testNames = 'Alice';
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(testNames);

    const allocator = new NameAllocator(testNamesPath);

    allocator.allocate(); // Alice

    const name1 = allocator.allocate('random_suffix');
    const name2 = allocator.allocate('random_suffix');

    expect(name1).toMatch(/^Worker-[a-z0-9]{6}$/);
    expect(name2).toMatch(/^Worker-[a-z0-9]{6}$/);
    expect(name1).not.toBe(name2);
  });

  it('should not allocate the same name twice', () => {
    const testNames = 'Alice\nBob\nAlice'; // Duplicate name
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(testNames);

    const allocator = new NameAllocator(testNamesPath);

    expect(allocator.allocate()).toBe('Alice');
    expect(allocator.allocate()).toBe('Bob');
    // Skip duplicate 'Alice' and generate fallback
    expect(allocator.allocate()).toBe('Worker-1');
  });

  it('draws from a new list, past the names in use', () => {
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue('Alice\nBob');
    const allocator = new NameAllocator(testNamesPath);
    allocator.allocate();
    allocator.replace(['Alice', 'Carol']);
    expect(allocator.allocate()).toBe('Carol');
  });

  it('skips the names of workers from before', () => {
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue('Alice\nBob');
    const allocator = new NameAllocator(testNamesPath);
    allocator.reserve(['Alice', 'Worker-1']);
    expect(allocator.allocate()).toBe('Bob');
    expect(allocator.allocate()).toBe('Worker-2');
  });

  it('should release names back to the pool', () => {
    const testNames = 'Alice\nBob';
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(testNames);

    const allocator = new NameAllocator(testNamesPath);

    const name1 = allocator.allocate(); // Alice
    const name2 = allocator.allocate(); // Bob

    expect(name1).toBe('Alice');
    expect(name2).toBe('Bob');
    expect(allocator.getAllocatedCount()).toBe(2);

    allocator.release('Alice');
    expect(allocator.getAllocatedCount()).toBe(1);
    expect(allocator.isAllocated('Alice')).toBe(false);
    expect(allocator.isAllocated('Bob')).toBe(true);
  });

  it('should check if a name is allocated', () => {
    const testNames = 'Alice\nBob';
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(testNames);

    const allocator = new NameAllocator(testNamesPath);

    expect(allocator.isAllocated('Alice')).toBe(false);

    allocator.allocate(); // Alice

    expect(allocator.isAllocated('Alice')).toBe(true);
    expect(allocator.isAllocated('Bob')).toBe(false);
  });
});
