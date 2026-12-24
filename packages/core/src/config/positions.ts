import { createHash } from 'crypto';
import type { z } from 'zod';
import type { PositionSchema } from './schemas';
import { NotFoundError } from '../errors';
import { canonicalJson } from '../events';
import { TOOL_CATALOG } from '../tool-catalog';
import type { LayerLevel, LayeredEntry } from './layered-registry';

export type PositionConfig = z.infer<typeof PositionSchema>;

/** Where a template comes from; a later level overrides an earlier one. */
export type TemplateLevel = LayerLevel;

/** A valid position template, as it is now. */
export type Template = LayeredEntry<PositionConfig>;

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

/**
 * What a template opens of the sandbox, whatever `config.yaml` says: the
 * network, and the images its tools and checks run in.
 */
export function sandboxOf(config: PositionConfig): {
  network?: 'egress';
  images?: string[];
} {
  const named = [
    config.execution?.image,
    config.execution?.browser_image,
    ...(config.checks ?? []).map(check => check.image),
  ].filter(image => image !== undefined);
  return {
    ...(config.execution?.network === 'egress' ? { network: 'egress' } : {}),
    ...(named.length === 0 ? {} : { images: [...new Set(named)] }),
  };
}

/**
 * Whether code its workers run can reach the network, whatever `config.yaml`
 * says: it asks for it and has a tool that runs code.
 */
export function opensNetwork(config: PositionConfig): boolean {
  const allowed: readonly string[] = config.tools?.allowed ?? [];
  return (
    config.execution?.network === 'egress' &&
    TOOL_CATALOG.some(
      tool => tool.category === 'execution' && allowed.includes(tool.id)
    )
  );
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
