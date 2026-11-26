import { createHash } from 'crypto';
import type { z } from 'zod';
import type { PositionSchema } from './schemas';
import { NotFoundError } from '../core/errors';
import { canonicalJson } from '../core/events';

export type PositionConfig = z.infer<typeof PositionSchema>;

/** Where a template comes from; a later level overrides an earlier one. */
export type TemplateLevel = 'builtin' | 'user' | 'project';

/** A valid position template, as it is now. */
export interface Template {
  config: PositionConfig;
  /** A hash of its content: workers keep the one they were hired with. */
  version: string;
  level: TemplateLevel;
  /** The file it was read from; empty for one made in code. */
  file: string;
  /** Things that are allowed but probably wrong. */
  warnings: string[];
}

/**
 * The position templates the office can hire from. `projectRoot` adds that
 * project's own templates.
 */
export interface PositionCatalog {
  get(id: string, projectRoot?: string): PositionConfig | undefined;
  /** Like `get`, but throws when the position doesn't exist. */
  require(id: string, projectRoot?: string): PositionConfig;
  list(projectRoot?: string): PositionConfig[];
  /** A template with its version and origin. */
  find(id: string, projectRoot?: string): Template | undefined;
  /** Save a template in a project's own folder. */
  save?(source: string, options: { projectRoot: string }): Template;
  /** Stop watching a project's own templates. */
  release?(projectRoot: string): void;
}

/** The version of a template: the same content, the same version. */
export function templateVersion(config: PositionConfig): string {
  return createHash('sha256')
    .update(canonicalJson(config))
    .digest('hex')
    .slice(0, 16);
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

  find(id: string): Template | undefined {
    const config = this.positions.get(id);
    return config === undefined
      ? undefined
      : {
          config,
          version: templateVersion(config),
          level: 'builtin',
          file: '',
          warnings: [],
        };
  }
}
