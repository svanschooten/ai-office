/**
 * Position templates from three folders: the package's, the user's
 * (`~/.ai-office/positions/`) and a project's
 * (`<project>/.ai-office/positions/`), each overriding the one before by id.
 * Watched folders are reloaded as files change; a file that stops being valid
 * keeps its previous version. How the folders are kept is `LayeredRegistry`'s.
 */

import * as path from 'path';
import { NotFoundError, ValidationError } from '../errors';
import {
  InvalidFile,
  LayeredChange,
  LayeredFolders,
  LayeredKind,
  LayeredRegistry,
} from './layered-registry';
import {
  PositionCatalog,
  PositionConfig,
  Template,
  templateVersion,
} from './positions';
import type { ModelRef } from './model-choice';
import { parseTemplate } from './template-validation';

export type TemplateFolders = LayeredFolders;
export type TemplateChange = LayeredChange;
export type InvalidTemplate = InvalidFile;

const MAX_TEMPLATE_BYTES = 256 * 1024;

export function isTemplateFile(name: string): boolean {
  return (
    (name.endsWith('.yaml') || name.endsWith('.yml')) &&
    !name.startsWith('.') &&
    // The CEO is not a position that can be hired
    name !== 'ceo.yaml'
  );
}

export function projectTemplatesDir(projectRoot: string): string {
  return path.join(projectRoot, '.ai-office', 'positions');
}

const POSITIONS: LayeredKind<PositionConfig> = {
  name: 'position template',
  field: 'template',
  projectDir: projectTemplatesDir,
  isFile: isTemplateFile,
  fileName: id => `${id}.yaml`,
  maxBytes: MAX_TEMPLATE_BYTES,
  parse: parseTemplate,
  idOf: config => config.id,
  version: templateVersion,
  checkSave: config => {
    if (config.id === 'ceo') {
      throw new ValidationError('id', '"ceo" is reserved');
    }
  },
};

export class TemplateRegistry
  extends LayeredRegistry<PositionConfig>
  implements PositionCatalog
{
  constructor(
    folders: TemplateFolders,
    /** What the positions that come with an older office still run on. */
    private readonly kept: () => ModelRef | undefined = () => undefined
  ) {
    super(folders, POSITIONS);
  }

  override find(id: string, projectRoot?: string): Template | undefined {
    const entry = super.find(id, projectRoot);
    return entry === undefined ? undefined : this.asBefore(entry);
  }

  override entries(projectRoot?: string): Template[] {
    return super.entries(projectRoot).map(entry => this.asBefore(entry));
  }

  /**
   * A position that comes with the office names no model. An office from
   * before 0.9.0 keeps the one it did name, until its user says otherwise
   * (ADR-040). Your own files say what they say.
   */
  private asBefore(entry: Template): Template {
    const kept = this.kept();
    const { config } = entry;
    if (
      kept === undefined ||
      entry.level !== 'builtin' ||
      config.default_backend !== undefined ||
      config.default_model !== undefined
    ) {
      return entry;
    }
    const filled = {
      ...config,
      default_backend: kept.backend,
      default_model: kept.model,
    };
    return {
      ...entry,
      config: filled,
      version: templateVersion(filled),
      kept: true,
    };
  }

  get(id: string, projectRoot?: string): PositionConfig | undefined {
    return this.find(id, projectRoot)?.config;
  }

  require(id: string, projectRoot?: string): PositionConfig {
    const position = this.get(id, projectRoot);
    if (position === undefined) throw new NotFoundError('Position', id);
    return position;
  }

  list(projectRoot?: string): PositionConfig[] {
    return this.templates(projectRoot).map(t => t.config);
  }

  /** The effective templates, by id. */
  templates(projectRoot?: string): Template[] {
    return this.entries(projectRoot);
  }

  /** Files that are invalid now. */
  invalidTemplates(projectRoot?: string): InvalidTemplate[] {
    return this.invalidFiles(projectRoot);
  }
}
