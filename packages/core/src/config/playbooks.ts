/**
 * Playbooks (ADR-023): know-how a worker reads when a task calls for it,
 * instead of carrying it in every prompt. A playbook is a Markdown file
 * with frontmatter:
 *
 * ```markdown
 * ---
 * id: write-tests
 * title: Writing tests
 * when: Before you write or change code that has tests
 * ---
 * The text, in Markdown.
 * ```
 *
 * They are kept like position templates, in three layers: the package's
 * (`playbooks/`), the user's (`~/.ai-office/playbooks/`) and a project's
 * (`<project>/.ai-office/playbooks/`), which workers can't write.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { z } from 'zod';
import { NotFoundError } from '../errors';
import { canonicalJson } from '../events';
import {
  InvalidFile,
  LayeredChange,
  LayeredEntry,
  LayeredFolders,
  LayeredKind,
  LayeredRegistry,
} from './layered-registry';
import type { Template } from './positions';

/**
 * Playbooks the office shipped once and no longer does. A position saved, or
 * a team proposed, before one went may still name it: hiring and reloading
 * leave it out rather than fail.
 */
export const RETIRED_PLAYBOOKS: ReadonlySet<string> = new Set([
  'review-submission',
]);

/** Most bytes a playbook file may have, frontmatter included. */
export const MAX_PLAYBOOK_BYTES = 8 * 1024;

/** Longest `when` line: it is in every prompt that lists the playbook. */
export const MAX_WHEN_CHARS = 200;

export const PlaybookIdSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'use lowercase letters, digits and single hyphens, like "write-tests"'
  );

const FrontmatterSchema = z
  .object({
    id: PlaybookIdSchema,
    title: z.string().trim().min(1).max(100),
    when: z
      .string()
      .trim()
      .min(1)
      .max(MAX_WHEN_CHARS)
      .refine(when => !when.includes('\n'), 'must be one line'),
  })
  .strict();

export interface Playbook {
  id: string;
  title: string;
  /** One line on when to read it; a prompt's index shows it. */
  when: string;
  /** The text `read_playbook` returns. */
  body: string;
}

export type PlaybookEntry = LayeredEntry<Playbook>;
export type PlaybookChange = LayeredChange;
export type InvalidPlaybook = InvalidFile;

/** Parse and check a playbook file; throws with what is wrong. */
export function parsePlaybook(source: string): {
  config: Playbook;
  warnings: string[];
} {
  const bytes = Buffer.byteLength(source, 'utf8');
  if (bytes > MAX_PLAYBOOK_BYTES) {
    throw new Error(
      `A playbook is at most ${MAX_PLAYBOOK_BYTES} bytes; this one has ${bytes}`
    );
  }
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(text);
  if (match === null) {
    throw new Error(
      'A playbook starts with frontmatter between two "---" lines, with id, title and when'
    );
  }
  const frontmatter = match[1]!;
  let data: unknown;
  try {
    data = yaml.parse(frontmatter);
  } catch (error) {
    throw new Error(
      `Its frontmatter is not valid YAML: ${error instanceof Error ? error.message : String(error)}. Put a value with ": " or " #" in quotes`,
      { cause: error }
    );
  }
  // YAML reads " #" in a plain value as a comment, and drops the rest
  const cut = commentedField(frontmatter);
  if (cut !== undefined) {
    throw new Error(
      `${cut}: YAML reads the text after " #" as a comment and leaves it out; put the value in quotes`
    );
  }
  const result = FrontmatterSchema.safeParse(data ?? {});
  if (!result.success) {
    throw new Error(
      result.error.issues
        .map(
          issue => `${issue.path.join('.') || 'frontmatter'}: ${issue.message}`
        )
        .join('; ')
    );
  }
  // Leading blank lines go, but not the first line's indent: it may start
  // an indented code block
  const body = match[2]!.replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  if (body.trim() === '')
    throw new Error('A playbook needs text after its frontmatter');
  return { config: { ...result.data, body }, warnings: [] };
}

/** A field whose plain (unquoted) value has a " #" comment in it. */
function commentedField(frontmatter: string): string | undefined {
  for (const line of frontmatter.split('\n')) {
    const field = /^(title|when):[ \t]+(.*)$/.exec(line);
    if (field === null) continue;
    const value = field[2]!;
    if (/^['"|>]/.test(value)) continue;
    if (/\s#/.test(value)) return field[1];
  }
  return undefined;
}

/** The version of a playbook: the same content, the same version. */
export function playbookVersion(playbook: Playbook): string {
  return createHash('sha256')
    .update(canonicalJson(playbook))
    .digest('hex')
    .slice(0, 16);
}

export interface PlaybookValidationResult {
  file: string;
  ok: boolean;
  error?: string;
  warnings?: string[];
}

/**
 * Validate playbook files as the office reads them: a regular file within
 * the size limit, with valid content. A hard link, which the office
 * refuses in a project's folder, and a file that another in the same
 * folder overrides by id, are warned of.
 */
export function validatePlaybookFiles(
  files: readonly string[]
): PlaybookValidationResult[] {
  const results = files.map(file => {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) throw new Error('Not a regular file');
      if (stat.size > MAX_PLAYBOOK_BYTES) {
        throw new Error(
          `A playbook is at most ${MAX_PLAYBOOK_BYTES} bytes; this one has ${stat.size}`
        );
      }
      const { config } = parsePlaybook(fs.readFileSync(file, 'utf8'));
      const warnings =
        stat.nlink > 1
          ? ["It is hard-linked: a project's playbooks folder refuses it"]
          : [];
      return { file, ok: true as const, id: config.id, warnings };
    } catch (error) {
      return {
        file,
        ok: false as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
  // In a folder, the later file name wins an id, as the office loads them
  const used = new Map<string, string>();
  const byName = (a: { file: string }, b: { file: string }) => {
    const [x, y] = [path.basename(a.file), path.basename(b.file)];
    return x < y ? -1 : x > y ? 1 : 0;
  };
  for (const result of [...results].sort(byName)) {
    if (result.ok) {
      used.set(`${path.dirname(result.file)}\0${result.id}`, result.file);
    }
  }
  return results.map(result => {
    if (!result.ok) return result;
    const { id, warnings, ...rest } = result;
    const winner = used.get(`${path.dirname(result.file)}\0${id}`);
    if (winner !== undefined && winner !== result.file) {
      warnings.push(
        `Not used: ${winner} has the same id, ${id}, and is used instead`
      );
    }
    return warnings.length === 0 ? rest : { ...rest, warnings };
  });
}

/** A position that names playbooks the office doesn't have. */
export interface MissingPlaybooks {
  position: string;
  /** The position's file. */
  file: string;
  playbooks: string[];
}

/** The positions that can't be hired from, as a playbook they name is gone. */
export function missingPlaybooks(
  templates: readonly Pick<Template, 'config' | 'file'>[],
  playbooks: Pick<PlaybookRegistry, 'list'>,
  projectRoot?: string
): MissingPlaybooks[] {
  const known = new Set(playbooks.list(projectRoot).map(p => p.id));
  return templates.flatMap(({ config, file }) => {
    const missing = (config.playbooks ?? []).filter(id => !known.has(id));
    return missing.length === 0
      ? []
      : [{ position: config.id, file, playbooks: missing }];
  });
}

export function isPlaybookFile(name: string): boolean {
  return name.endsWith('.md') && !name.startsWith('.');
}

export function projectPlaybooksDir(projectRoot: string): string {
  return path.join(projectRoot, '.ai-office', 'playbooks');
}

const PLAYBOOKS: LayeredKind<Playbook> = {
  name: 'playbook',
  field: 'playbook',
  projectDir: projectPlaybooksDir,
  isFile: isPlaybookFile,
  fileName: id => `${id}.md`,
  maxBytes: MAX_PLAYBOOK_BYTES,
  parse: parsePlaybook,
  idOf: playbook => playbook.id,
  version: playbookVersion,
};

/** The playbooks the office has; `projectRoot` adds that project's. */
export class PlaybookRegistry extends LayeredRegistry<Playbook> {
  constructor(folders: LayeredFolders) {
    super(folders, PLAYBOOKS);
  }

  get(id: string, projectRoot?: string): Playbook | undefined {
    return this.find(id, projectRoot)?.config;
  }

  require(id: string, projectRoot?: string): Playbook {
    const playbook = this.get(id, projectRoot);
    if (playbook === undefined) throw new NotFoundError('Playbook', id);
    return playbook;
  }

  list(projectRoot?: string): Playbook[] {
    return this.entries(projectRoot).map(entry => entry.config);
  }
}
