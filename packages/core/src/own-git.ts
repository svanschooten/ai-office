/**
 * The user's own git (ADR-035): a project's work on a branch of the
 * repository its folder is in, and that branch pushed, each once the user
 * agreed.
 */
import type { FileChange, LeftOut } from './save-points';
import type { ProjectId } from './types';

/** The most characters of a message. */
export const MAX_COMMIT_MESSAGE = 20_000;

export interface CommitFile {
  /** From the project's folder. */
  path: string;
  change: FileChange['change'];
  /**
   * It wasn't as in the commit before when the project began, so it holds
   * work of the user's own too.
   */
  yours?: true | undefined;
}

export interface CommitPreview {
  branch: string;
  /** The branch isn't there yet. */
  isNew: boolean;
  /** The commit it goes on; unset for the first of a repository. */
  onto?: string | undefined;
  /** The name and address it is made with. */
  author: string;
  message: string;
  /** The first ones; `count` has how many there are. */
  files: CommitFile[];
  count: number;
  /** Files that the office never saves, and so doesn't commit. */
  leftOut: LeftOut[];
  /** The repository has hooks, which don't run. */
  hooks: boolean;
  /** Its workers may still be changing files. */
  working: boolean;
  /** Names all of this but the message, to agree to. */
  version: string;
}

export interface ProjectCommit {
  /** `C1`, `C2`, … within its project. */
  id: string;
  projectId: ProjectId;
  /** What git calls it. */
  commit: string;
  branch: string;
  /** The first line of its message. */
  title: string;
  files: number;
  createdAt: string;
  /** Where it was pushed to last; without a login. */
  pushedTo?: string | undefined;
  pushedAt?: string | undefined;
}

export interface PushPreview {
  commit: ProjectCommit;
  /** Where it can go. */
  remotes: {
    name: string;
    url: string;
    /**
     * Commits that the office didn't make and that go along, as git doesn't
     * know them to be there; newest first, and the first ones only.
     */
    along: { count: number; commits: { commit: string; title: string }[] };
  }[];
}

export interface CommitChoice {
  branch?: string | undefined;
  /** Only these, from the project's folder; all that changed when unset. */
  files?: readonly string[] | undefined;
}

export interface OwnGitService {
  /** What a commit would be, without making one. */
  preview(projectId: ProjectId, choice: CommitChoice): Promise<CommitPreview>;
  commit(
    projectId: ProjectId,
    choice: CommitChoice & { message: string; version: string }
  ): Promise<ProjectCommit>;
  /** Oldest first. */
  list(projectId: ProjectId): Promise<ProjectCommit[]>;
  /** The last commit when no id is given. */
  previewPush(projectId: ProjectId, id?: string): Promise<PushPreview>;
  /** @param url The address the user was shown */
  push(
    projectId: ProjectId,
    id: string,
    to: { remote: string; url: string }
  ): Promise<ProjectCommit>;
}
