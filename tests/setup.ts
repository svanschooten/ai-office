// Global test setup
import { vi } from 'vitest';

// Mock console.log to keep test output clean
vi.spyOn(console, 'log').mockImplementation(() => {});
// console.error is NOT mocked to allow seeing validation errors during development
