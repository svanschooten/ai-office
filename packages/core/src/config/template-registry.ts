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
  constructor(folders: TemplateFolders) {
    super(folders, POSITIONS);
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
