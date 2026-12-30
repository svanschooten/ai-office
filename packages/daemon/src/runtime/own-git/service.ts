/**
 * Puts a project's work on a branch of the user's own repository, and pushes
 * it (ADR-035). What the user agreed to is what is done: anything that
 * changed since is refused.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { GlobalConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import {
  MAX_COMMIT_MESSAGE,
  type CommitChoice,
  type CommitPreview,
  type OwnGitService,
  type ProjectCommit,
  type PushPreview,
} from '@svanschooten/ai-office-core/own-git';
import { oneLine, signOff } from '@svanschooten/ai-office-core/sign-off';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import type { z } from 'zod';
import type { OfficeDatabase } from '../../store/office-database';
import type { CommitRecord } from '../../store/repositories/commits';
import { emitSafely } from '../event-bus';
import { MAX_LISTED, type ProjectWork } from '../save-points/service';
import { OwnRepository, type Where } from './repository';

const MAX_LEFT_OUT = 100;
const MAX_TITLE = 72;
/** The user's own commits that a push names. */
const MAX_ALONG = 20;
/** Tasks and workers that a message names. */
const MAX_NAMED = 20;

export interface OwnGitDeps {
  database: OfficeDatabase;
  events: EventSink;
  project: (id: ProjectId) => Project | undefined;
  settings: () => z.infer<typeof GlobalConfigSchema>['git'];
  /** Unset for an office without save points. */
  work:
    | (<T>(
        projectId: ProjectId,
        use: (work: ProjectWork) => Promise<T>
      ) => Promise<T>)
    | undefined;
  version: string;
}

/** What a commit would be, and what it takes to make it. */
interface Planned {
  preview: CommitPreview;
  repository: OwnRepository;
  tree: string;
  /** Where the branch is now; unset when it isn't there. */
  tip: string | undefined;
  beganAt: string | undefined;
}

export class OwnGit implements OwnGitService {
  /** One thing at a time: two commits could be for the same branch. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: OwnGitDeps) {}

  async preview(
    projectId: ProjectId,
    choice: CommitChoice
  ): Promise<CommitPreview> {
    return this.alone(async () => (await this.plan(projectId, choice)).preview);
  }

  async commit(
    projectId: ProjectId,
    {
      message,
      version,
      ...choice
    }: CommitChoice & { message: string; version: string }
  ): Promise<ProjectCommit> {
    const text = requireMessage(message);
    return this.alone(async () => {
      const { preview, repository, tree, tip, beganAt } = await this.plan(
        projectId,
        choice
      );
      if (preview.version !== version) {
        throw new ConflictError(
          'The files or the branch changed since you were shown what the commit would be. Look at it again, then decide.'
        );
      }
      const commit = await repository.makeCommit(
        preview.branch,
        preview.onto,
        tip,
        tree,
        text
      );
      const made = await this.deps.database.commits.add({
        projectId,
        commit,
        branch: preview.branch,
        beganAt,
        title: text.split('\n')[0]!,
        files: preview.count,
      });
      emitSafely(this.deps.events, {
        type: 'project.committed',
        actor: 'user',
        projectId,
        data: { id: made.id, commit, branch: preview.branch },
      });
      return shown(made);
    });
  }

  async list(projectId: ProjectId): Promise<ProjectCommit[]> {
    return (await this.deps.database.commits.list(projectId)).map(shown);
  }

  async previewPush(projectId: ProjectId, id?: string): Promise<PushPreview> {
    const { repository } = await this.open(projectId);
    const commit = await this.pick(projectId, id);
    const remotes = await repository.remotes();
    if (remotes.length === 0) {
      throw new ConflictError(
        'The repository has no remote to push to. Add one with: git remote add origin <address>'
      );
    }
    const usable = remotes.filter(({ urls }) => urls.length === 1);
    if (usable.length === 0) throw severalAddresses(remotes[0]!.name);
    const ours = new Set(
      (await this.deps.database.commits.list(projectId)).map(c => c.commit)
    );
    return {
      commit: shown(commit),
      remotes: await Promise.all(
        usable.map(async ({ name, urls }) => {
          const along = (
            await repository.goesAlong(name, commit.commit)
          ).filter(one => !ours.has(one));
          return {
            name,
            url: urls[0]!,
            along: {
              count: along.length,
              commits: await repository.titles(along.slice(0, MAX_ALONG)),
            },
          };
        })
      ),
    };
  }

  async push(
    projectId: ProjectId,
    id: string,
    { remote, url }: { remote: string; url: string }
  ): Promise<ProjectCommit> {
    return this.alone(async () => {
      const { repository } = await this.open(projectId);
      const commit = await this.pick(projectId, id);
      const to = (await repository.remotes()).find(r => r.name === remote);
      if (to === undefined) throw new NotFoundError('Remote', remote);
      if (to.urls.length > 1) throw severalAddresses(remote);
      if (to.urls[0] !== url) {
        throw new ConflictError(
          `The remote ${remote} is at another address than you were shown. Look at it again, then decide.`
        );
      }
      await repository.push(remote, commit.commit, commit.branch);
      const pushed = await this.deps.database.commits.pushed(commit, url);
      emitSafely(this.deps.events, {
        type: 'project.pushed',
        actor: 'user',
        projectId,
        data: {
          id: commit.id,
          commit: commit.commit,
          branch: commit.branch,
          remote,
        },
      });
      return shown(pushed);
    });
  }

  private alone<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async pick(projectId: ProjectId, id?: string): Promise<CommitRecord> {
    const all = await this.deps.database.commits.list(projectId);
    const found =
      id === undefined ? all.at(-1) : all.find(c => c.id === id.toUpperCase());
    if (found !== undefined) return found;
    if (id !== undefined) throw new NotFoundError('Commit', id);
    throw new ConflictError(
      'The office made no commit of this project yet. Make one with: ai-office git commit'
    );
  }

  private async open(
    projectId: ProjectId
  ): Promise<{ project: Project; repository: OwnRepository; where: Where }> {
    const project = this.deps.project(projectId);
    if (project === undefined) throw new NotFoundError('Project', projectId);
    if (!fs.existsSync(project.rootDirectory)) {
      throw new ConflictError(
        `The project's folder ${project.rootDirectory} is not there`
      );
    }
    const repository = new OwnRepository(project.rootDirectory);
    const where = await repository.where();
    if (where === undefined) {
      throw new ConflictError(
        `The project's folder is in no git repository. Make one with: git init ${project.rootDirectory}`
      );
    }
    return { project, repository, where };
  }

  private async plan(
    projectId: ProjectId,
    choice: CommitChoice
  ): Promise<Planned> {
    const { work } = this.deps;
    if (work === undefined) {
      throw new ConflictError(
        'This office makes no save points, so it does not know what the project changed'
      );
    }
    const { project, repository, where } = await this.open(projectId);
    const earlier = await this.deps.database.commits.list(projectId);
    const branch =
      choice.branch ??
      earlier.at(-1)?.branch ??
      `ai-office/${slug(project.name ?? project.id)}`;
    await repository.requireBranchName(branch);
    const tip = await repository.branch(branch);
    const last = earlier.filter(c => c.branch === branch).at(-1);
    if (tip !== undefined && last === undefined) {
      throw new ConflictError(
        `The branch ${branch} is there already, and the office didn't make it for this project. Choose another name.`
      );
    }
    if (tip !== undefined && (await repository.inUse(branch))) {
      throw new ConflictError(
        `You are on the branch ${branch}. Go to another one first, or choose another name.`
      );
    }
    const onto = tip ?? where.head;
    const beganAt = tip === undefined ? where.head : last?.beganAt;

    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-commit-'));
    try {
      return await work(projectId, async files => {
        const chosen = choose(files, choice.files);
        const inRepository = chosen.map(file => `${where.prefix}${file}`);
        const lay = async (at: 'start' | 'now') => {
          const top = path.join(scratch, at);
          fs.mkdirSync(path.join(top, where.prefix), { recursive: true });
          await files.layOut(chosen, path.join(top, where.prefix), at);
          return top;
        };
        if (tip !== undefined && last !== undefined && last.commit !== tip) {
          await requireUntouched(
            repository,
            last.commit,
            tip,
            inRepository,
            branch
          );
        }
        const built = await repository.build(
          onto,
          await lay('now'),
          inRepository
        );
        if (built.files.length === 0) {
          throw new ConflictError(
            tip === undefined
              ? 'There is nothing to commit: the files are as in your last commit'
              : `There is nothing to commit: the files are as on the branch ${branch}`
          );
        }
        const before = await repository.build(
          beganAt,
          await lay('start'),
          inRepository
        );
        const yours = new Set(before.files.map(file => file.path));
        const short = (name: string) => name.slice(where.prefix.length);
        const preview: Omit<CommitPreview, 'version'> = {
          branch,
          isNew: tip === undefined,
          onto,
          author: where.author,
          message: await this.message(
            project,
            where.author,
            earlier.at(-1)?.createdAt
          ),
          files: built.files.slice(0, MAX_LISTED).map(file => ({
            path: short(file.path),
            change: file.change,
            ...(yours.has(file.path) ? { yours: true as const } : {}),
          })),
          count: built.files.length,
          leftOut: files.leftOut.slice(0, MAX_LEFT_OUT),
          hooks: await repository.hasHooks(),
          working: project.status === 'executing',
        };
        return {
          preview: {
            ...preview,
            version: createHash('sha256')
              .update(
                JSON.stringify([built.tree, onto, tip, branch, where.author])
              )
              .digest('hex')
              .slice(0, 16),
          },
          repository,
          tree: built.tree,
          tip,
          beganAt,
        };
      });
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }

  /** What the commit says, for the user to change. */
  private async message(
    project: Project,
    author: string,
    since: string | undefined
  ): Promise<string> {
    const { database, settings, version } = this.deps;
    const tasks = (await database.tasks.list(project.id)).filter(
      task =>
        task.status === 'done' &&
        (since === undefined || task.updatedAt > since)
    );
    const name = oneLine(project.name ?? project.id);
    const title =
      name.length > MAX_TITLE ? `${name.slice(0, MAX_TITLE - 1)}…` : name;
    const body =
      project.kind === 'job'
        ? ''
        : [
            ...tasks
              .slice(0, MAX_NAMED)
              .map(task => `- ${oneLine(task.title)}`),
            ...(tasks.length > MAX_NAMED
              ? [`- and ${tasks.length - MAX_NAMED} more tasks`]
              : []),
          ].join('\n');
    const { sign_off, sign_off_template, signed_off_by } = settings();
    const lines: string[] = [];
    if (sign_off && project.withoutSignOff !== true) {
      const [used, workers] = await Promise.all([
        database.usage.groups({ projectId: project.id }),
        this.workers(project.id),
      ]);
      const checked = tasks.flatMap(task => task.checkRun?.results ?? []);
      const passed = checked.filter(
        result => result.outcome === 'passed'
      ).length;
      const cost = used.reduce((sum, { cost: its }) => sum + its, 0);
      const spent = used.reduce(
        (sum, { inputTokens, outputTokens }) =>
          sum + inputTokens + outputTokens,
        0
      );
      lines.push(
        signOff(sign_off_template, {
          'project.id': project.id,
          'project.name': name,
          'routine.name': await this.routine(project.id),
          tasks: some(tasks.map(task => task.id)),
          workers: some(workers),
          models: some([...new Set(used.map(({ model }) => model))]),
          checks:
            checked.length === 0 ? '' : `${passed} of ${checked.length} passed`,
          'approved.by': author,
          'office.version': version,
          date: new Date().toISOString().slice(0, 10),
          tokens: spent === 0 ? '' : String(spent),
          cost: cost === 0 ? '' : `$${cost.toFixed(2)}`,
        })
      );
    }
    if (signed_off_by) lines.push(`Signed-off-by: ${author}`);
    return [title, body, lines.filter(line => line !== '').join('\n')]
      .filter(part => part !== '')
      .join('\n\n');
  }

  private async workers(projectId: ProjectId): Promise<string[]> {
    const { database } = this.deps;
    const ids = new Set(await database.usage.workersOf(projectId));
    return (await database.workers.list())
      .filter(({ config }) => ids.has(config.id))
      .map(({ config }) => `${config.name} (${config.position})`);
  }

  private async routine(projectId: ProjectId): Promise<string> {
    const { routines } = this.deps.database;
    for (const routine of await routines.list()) {
      const runs = await routines.runs(routine.id);
      if (runs.some(run => run.projectId === projectId)) return routine.name;
    }
    return '';
  }
}

const severalAddresses = (remote: string) =>
  new ConflictError(
    `The remote ${remote} pushes to more than one address, and the office pushes to one at a time. Push the branch yourself, or add a remote with one address.`
  );

const shown = ({
  id,
  projectId,
  commit,
  branch,
  title,
  files,
  createdAt,
  pushedTo,
  pushedAt,
}: CommitRecord): ProjectCommit => ({
  id,
  projectId,
  commit,
  branch,
  title,
  files,
  createdAt,
  pushedTo,
  pushedAt,
});

const some = (all: readonly string[]): string =>
  all.length > MAX_NAMED
    ? `${all.slice(0, MAX_NAMED).join(', ')} and ${all.length - MAX_NAMED} more`
    : all.join(', ');

/** What a branch can be called after a project. */
export const slug = (name: string): string =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/g, '') || 'project';

function requireMessage(message: string): string {
  const text = message
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .trim();
  if (text === '') throw new ValidationError('message', 'is empty');
  if (text.length > MAX_COMMIT_MESSAGE) {
    throw new ValidationError(
      'message',
      `is longer than ${MAX_COMMIT_MESSAGE} characters`
    );
  }
  return `${text}\n`;
}

/** The files to commit: those named, or all that changed. */
function choose(
  { changes }: ProjectWork,
  named: readonly string[] | undefined
): string[] {
  const all = changes.map(({ path: file }) => file);
  if (named === undefined) return all;
  const known = new Set(all);
  const unknown = named.filter(file => !known.has(file));
  if (unknown.length > 0) {
    throw new ConflictError(
      `The project didn't change ${unknown.slice(0, 5).join(', ')}, or the office doesn't save it`
    );
  }
  return [...new Set(named)];
}

/** Your own work on the office's branch is not written over. */
async function requireUntouched(
  repository: OwnRepository,
  last: string,
  tip: string,
  files: readonly string[],
  branch: string
): Promise<void> {
  const ours = new Set(files);
  const both = (await repository.changed(last, tip)).filter(file =>
    ours.has(file)
  );
  if (both.length === 0) return;
  throw new ConflictError(
    `${both.slice(0, 5).join(', ')} changed on the branch ${branch} since the office's last commit there. Choose another branch, or leave those files out.`
  );
}
