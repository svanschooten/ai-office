/**
 * New `server` settings from a client are on trial once the office restarts
 * with them: a wrong address could keep every client out, so without a
 * "keep" from one that got through, the old ones come back (ADR-027). What
 * is edited in `config.yaml` itself is not on trial: who can do that can
 * also correct it.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { GlobalConfig } from '@svanschooten/ai-office-core/config';
import { ServerConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import {
  documentData,
  parseYamlDocument,
  readYamlSource,
  replaceInDocument,
  writeFileAtomic,
} from '@svanschooten/ai-office-core/config/yaml-edit';
import { canonicalJson } from '@svanschooten/ai-office-core/events';

export type ServerSettings = GlobalConfig['server'];

/** How long the user has to say that the new settings work. */
export const TRIAL_MS = 2 * 60_000;

interface Proposal {
  /** What a client saved, defaults filled in. */
  proposed: ServerSettings;
  /** What the file had before; absent when it had none. */
  before?: Record<string, unknown> | undefined;
}

const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

const proposalFile = (home: string) => path.join(home, 'server-trial.json');

function read(home: string): Proposal | undefined {
  try {
    const found = JSON.parse(
      fs.readFileSync(proposalFile(home), 'utf8')
    ) as Partial<Proposal>;
    return {
      proposed: ServerConfigSchema.parse(found.proposed),
      ...(found.before === undefined ? {} : { before: found.before }),
    };
  } catch {
    return undefined;
  }
}

/** The proposal, if `server` is still what the client saved. */
export function proposalFor(
  home: string,
  server: ServerSettings
): Proposal | undefined {
  const found = read(home);
  return found !== undefined && same(found.proposed, server)
    ? found
    : undefined;
}

export function forgetProposal(home: string): void {
  fs.rmSync(proposalFile(home), { force: true });
}

/**
 * Note that a client changed `server` from `was`, which the file wrote as
 * `written`, to `next`. What comes back is what `running` has: a change that
 * never ran is no way back.
 */
export function proposeServer(
  home: string,
  change: {
    running: ServerSettings;
    was: ServerSettings;
    written: unknown;
    next: ServerSettings;
  }
): void {
  const { running, was, next } = change;
  if (same(next, running)) {
    forgetProposal(home);
    return;
  }
  const earlier = proposalFor(home, was);
  const before =
    earlier !== undefined
      ? earlier.before
      : same(was, running)
        ? (change.written as Record<string, unknown> | undefined)
        : { ...running };
  writeFileAtomic(
    proposalFile(home),
    `${JSON.stringify({ proposed: next, ...(before == null ? {} : { before }) })}\n`,
    0o600
  );
}

/** The settings that come back. */
export const serverBefore = ({ before }: Proposal): ServerSettings =>
  ServerConfigSchema.parse(before ?? {});

/**
 * Put `server` in `config.yaml` back as it was, unless someone has edited it
 * there since: then it returns false. The rest of the file stays.
 */
export function restoreServer(configFile: string, proposal: Proposal): boolean {
  const doc = parseYamlDocument(
    readYamlSource(configFile),
    path.basename(configFile)
  );
  const data = documentData(doc) as Record<string, unknown> | null;
  const now = ServerConfigSchema.safeParse(data?.['server'] ?? {});
  if (!now.success || !same(now.data, proposal.proposed)) return false;
  if (proposal.before === undefined) doc.delete('server');
  else replaceInDocument(doc, proposal.before, ['server']);
  const mode = fs.statSync(configFile).mode & 0o777;
  writeFileAtomic(configFile, doc.toString(), mode);
  return true;
}
