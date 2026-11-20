import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { PositionSchema } from '../data/config/schemas';
import { loadPositionConfig } from '../data/config/loader';
import { NotFoundError } from '../shared/errors';
import { Logger } from '../shared/logger';

export type PositionConfig = z.infer<typeof PositionSchema>;

/** The position templates the office can hire from. */
export interface PositionCatalog {
  get(id: string): PositionConfig | undefined;
  /** Like `get`, but throws when the position doesn't exist. */
  require(id: string): PositionConfig;
  list(): PositionConfig[];
}

/** A catalog over a fixed set of positions. */
export class StaticPositionCatalog implements PositionCatalog {
  private readonly positions: Map<string, PositionConfig>;

  constructor(positions: Iterable<PositionConfig>) {
    this.positions = new Map(Array.from(positions, p => [p.id, p]));
  }

  get(id: string): PositionConfig | undefined {
    return this.positions.get(id);
  }

  require(id: string): PositionConfig {
    const position = this.positions.get(id);
    if (position === undefined) throw new NotFoundError('Position', id);
    return position;
  }

  list(): PositionConfig[] {
    return Array.from(this.positions.values());
  }
}

/**
 * Load every position template in a folder, except `ceo.yaml`. Invalid
 * templates are skipped with a warning, so one typo can't stop the office.
 */
export function loadPositions(dir: string): StaticPositionCatalog {
  const positions: PositionConfig[] = [];
  if (fs.existsSync(dir)) {
    for (const file of fs.readdirSync(dir).sort()) {
      if (!file.endsWith('.yaml') || file === 'ceo.yaml') continue;
      try {
        positions.push(loadPositionConfig(path.join(dir, file)));
      } catch (error) {
        Logger.warn(`Skipping invalid position template ${file}`, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  return new StaticPositionCatalog(positions);
}
