/** `--attach`: photos and files that go with what you type. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Command } from 'commander';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
} from '@svanschooten/ai-office-core/attachments';
import { terminalSafe } from '@svanschooten/ai-office-core/terminal';
import type { PostUploadsQuery } from '../api/client';
import type { CommandContext } from '../context';
import { UsageError } from '../errors';

export interface AttachOptions {
  attach?: string[] | undefined;
}

export function withAttach(command: Command): Command {
  return command.option(
    '--attach <file>',
    'Send a photo (PNG, JPEG, GIF, WebP) or a text file along; more than once for more',
    (file: string, others: string[] | undefined) => [...(others ?? []), file]
  );
}

/** Read a file of yours, all before anything is sent. */
function read(context: CommandContext, given: string) {
  const file = path.resolve(context.environment.cwd, given);
  const stats = fs.statSync(file, { throwIfNoEntry: false });
  // Not a pipe or a device, which has no end
  if (stats?.isFile() !== true) {
    throw new UsageError(`${given} is not a file`);
  }
  if (stats.size > MAX_ATTACHMENT_BYTES) {
    throw new UsageError(
      `${given} is larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`
    );
  }
  return { name: path.basename(file), bytes: fs.readFileSync(file) };
}

/**
 * Give the office the files, say what to know of them, and send: `send` gets
 * their ids. When it fails, or gives undefined because you said no, they are
 * thrown away.
 */
export async function withAttached<T>(
  context: CommandContext,
  { attach }: AttachOptions,
  sent: Omit<PostUploadsQuery, 'name'>,
  send: (files: string[] | undefined) => Promise<T>
): Promise<T> {
  if (attach === undefined) return send(undefined);
  if (attach.length > MAX_ATTACHMENTS) {
    throw new UsageError(`Attach at most ${MAX_ATTACHMENTS} files at a time`);
  }
  const files = attach.map(given => read(context, given));
  const ids: string[] = [];
  const discard = () =>
    Promise.all(
      ids.map(id => context.client.deleteUploadsById(id).catch(() => undefined))
    );
  try {
    for (const { name, bytes } of files) {
      const kept = await context.client
        .postUploads(bytes, { ...sent, name })
        .catch((error: unknown) => {
          if (error instanceof Error)
            error.message = `${name}: ${error.message}`;
          throw error;
        });
      ids.push(kept.id);
      // On stderr, so that `--json` says them too
      for (const warning of kept.warnings) {
        context.environment.io.err(`${terminalSafe(`Warning: ${warning}`)}\n`);
      }
    }
    const result = await send(ids);
    if (result === undefined) await discard();
    return result;
  } catch (error) {
    await discard();
    throw error;
  }
}
