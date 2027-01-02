import { z } from 'zod';
import type { Principal } from '@svanschooten/ai-office-core/auth';
import type { Project } from '@svanschooten/ai-office-core/types';
import {
  NotFoundError,
  UnavailableError,
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { MAX_ATTACHMENTS } from '@svanschooten/ai-office-core/attachments';
import type { Attach, Attachments } from '../../runtime/attachments';
import { validateRootDirectory } from '../guards';
import type { ApiDeps } from './deps';

export const IdParams = z.strictObject({ id: z.string().min(1) });

/** The budget in a request: positive limits, at least one. */
export const BudgetBody = z
  .strictObject({
    tokens: z.number().int().positive().optional(),
    cost: z.number().positive().optional(),
    workerTokens: z.number().int().positive().optional(),
  })
  .refine(b => Object.keys(b).length > 0, 'names no limit');

/** A folder a request names. */
export const FolderPath = z
  .string()
  .min(1, 'The folder is empty')
  .refine(folder => folder.trim() !== '', 'The folder is empty');

/** The project, or a 404. */
export function requireProject(deps: ApiDeps, id: string): Project {
  const project = deps.ceo.projects.getProject(id);
  if (project === undefined) throw new NotFoundError('Project', id);
  return project;
}

/** The ids of uploaded files a request sends along. */
export const Files = z
  .array(z.string().min(1).max(100))
  .max(MAX_ATTACHMENTS)
  .optional();

export function attachmentsOf(deps: ApiDeps): Attachments {
  const { attachments } = deps.ceo;
  if (attachments === undefined) {
    throw new UnavailableError('This office takes no files');
  }
  return attachments;
}

/**
 * Send something with uploaded files: `run` is given how to put them into the
 * project, which says what to tell of them.
 */
export function withFiles<T>(
  deps: ApiDeps,
  principal: Principal,
  files: readonly string[] | undefined,
  run: (attach: Attach | undefined) => Promise<T>
): Promise<T> {
  if (files === undefined || files.length === 0) return run(undefined);
  return attachmentsOf(deps).send(files, principal.tokenId, run);
}

/** The text with what is told of the files after it. */
export async function withNote(
  text: string | undefined,
  attach: Attach | undefined,
  project: Project
): Promise<string | undefined> {
  if (attach === undefined) return text;
  const note = await attach(project.id, project.rootDirectory);
  return text === undefined ? note : `${text}\n\n${note}`;
}

/** The folder a request names, or a refusal of it. */
export function safeRoot(deps: ApiDeps, rootDirectory: string): string {
  try {
    return validateRootDirectory(rootDirectory, deps.workspace);
  } catch (error) {
    throw new ValidationError('rootDirectory', errorMessage(error));
  }
}

/**
 * What the user typed themself, to draft facts to remember from (ADR-034).
 * Here, as every other text passes an agent first. A token limited to some
 * projects has no part in what the office remembers.
 */
export async function hearUser(
  deps: ApiDeps,
  principal: Principal,
  projectId: string | undefined,
  text: string | undefined
): Promise<void> {
  if (principal.projects !== undefined) return;
  if (projectId === undefined || text === undefined) return;
  await deps.ceo.memory.hear(projectId, text);
}

export const done = { success: true } as const;

/** Another backend or model for an agent, from its next turn on. */
export const ModelChangeBody = z
  .strictObject({
    backend: z.string().min(1).max(100).optional(),
    model: z.string().min(1).max(200).optional(),
  })
  .refine(b => b.backend !== undefined || b.model !== undefined, {
    message: 'names neither a backend nor a model',
  });

/** The change applied to what an agent calls now; the backend must exist. */
export function modelChange(
  deps: ApiDeps,
  current: { backend: string; model: string },
  change: z.output<typeof ModelChangeBody>
): { backend: string; model: string } {
  const backend = change.backend ?? current.backend;
  if (deps.backends.get(backend) === undefined) {
    throw new ValidationError('backend', `there is no backend "${backend}"`);
  }
  return { backend, model: change.model ?? current.model };
}

export const SavePointId = z.string().regex(/^S\d+$/i, 'is not a save point');
/** By its path in the project, with `/` between folders. */
export const ProjectPath = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    value =>
      !value.includes('\0') &&
      value.split('/').every(part => !['', '.', '..'].includes(part)),
    'is not a path in the project'
  );

/** What a caller read in the office's home: it is on the office's computer. */
export const DesktopProof = z.string().min(1).max(200).optional();
