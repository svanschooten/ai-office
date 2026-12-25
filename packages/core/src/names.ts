/**
 * Name allocator for AI.Office workers
 *
 * Manages the allocation of human-readable names to workers from a name pool.
 */

import * as fs from 'fs';
import { ConfigurationError } from './errors';

/**
 * Name allocation strategy
 */
export type NameCollisionStrategy = 'numerical_suffix' | 'random_suffix';

/** The names in a file, one per line. */
export function readNames(filePath: string): string[] {
  try {
    if (!fs.existsSync(filePath)) {
      throw new ConfigurationError(`Names file not found: ${filePath}`);
    }
    return fs
      .readFileSync(filePath, 'utf8')
      .split('\n')
      .map(name => name.trim())
      .filter(name => name.length > 0);
  } catch (error) {
    if (error instanceof ConfigurationError) throw error;
    throw new ConfigurationError(
      `Failed to load names from ${filePath}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * Name allocator class
 */
export class NameAllocator {
  private names: string[] = [];
  private currentIndex: number = 0;
  private allocatedNames: Set<string> = new Set();

  /**
   * Create a new name allocator
   * @param namesFilePath Path to the names file
   */
  constructor(namesFilePath: string) {
    this.loadNames(namesFilePath);
  }

  /**
   * Load names from a file
   * @param filePath Path to the names file
   */
  private loadNames(filePath: string): void {
    this.names = readNames(filePath);
    if (this.names.length === 0) {
      throw new ConfigurationError(`Names file is empty: ${filePath}`);
    }
  }

  /** Don't hand out these: workers from before the daemon started have them. */
  reserve(names: Iterable<string>): void {
    for (const name of names) this.allocatedNames.add(name);
  }

  /** Draw from these names from now on; names in use are skipped. */
  replace(names: readonly string[]): void {
    this.names = [...names];
    this.currentIndex = 0;
  }

  /**
   * Allocate a new name
   * @param strategy Strategy to handle name collisions
   * @returns A unique name
   */
  allocate(strategy: NameCollisionStrategy = 'numerical_suffix'): string {
    /**
     * Try to get a name from the predefined list
     */
    while (this.currentIndex < this.names.length) {
      const name = this.names[this.currentIndex];
      this.currentIndex++;

      if (name !== undefined && !this.allocatedNames.has(name)) {
        this.allocatedNames.add(name);
        return name;
      }
    }

    /**
     * If we've exhausted the list or there's a collision, use the strategy
     */
    return this.generateFallbackName(strategy);
  }

  /**
   * Generate a fallback name when the predefined list is exhausted
   * @param strategy Strategy to handle name collisions
   * @returns A fallback name
   */
  private generateFallbackName(strategy: NameCollisionStrategy): string {
    const baseName = 'Worker';

    switch (strategy) {
      case 'numerical_suffix': {
        let counter = 1;
        let candidateName: string;
        do {
          candidateName = `${baseName}-${counter}`;
          counter++;
        } while (this.allocatedNames.has(candidateName));

        this.allocatedNames.add(candidateName);
        return candidateName;
      }

      case 'random_suffix': {
        let randomCandidate: string;
        do {
          const randomSuffix = Math.random().toString(36).substring(2, 8);
          randomCandidate = `${baseName}-${randomSuffix}`;
        } while (this.allocatedNames.has(randomCandidate));

        this.allocatedNames.add(randomCandidate);
        return randomCandidate;
      }

      default:
        throw new ConfigurationError(
          `Unknown name collision strategy: ${strategy}`
        );
    }
  }

  /**
   * Release a name back to the pool
   * @param name Name to release
   */
  release(name: string): void {
    this.allocatedNames.delete(name);
  }

  /**
   * Check if a name is already allocated
   * @param name Name to check
   * @returns True if the name is allocated
   */
  isAllocated(name: string): boolean {
    return this.allocatedNames.has(name);
  }

  /**
   * Get the total number of names available
   * @returns Number of names in the pool
   */
  getTotalNames(): number {
    return this.names.length;
  }

  /**
   * Get the number of names already allocated
   * @returns Number of allocated names
   */
  getAllocatedCount(): number {
    return this.allocatedNames.size;
  }
}
