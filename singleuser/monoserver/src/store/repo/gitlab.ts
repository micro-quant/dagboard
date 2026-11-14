// GitLab's REST API for the repos the workspace is kept in, as api.ts's GitHub's is, with
// the user's own token. A project's path may hold its groups, such as `team/research/dagboards`.
//
// A sync reads the branch, and the commit and its tree, 100 entries a page, only when the branch
// moved. GitLab's tree gives no sizes, so the folder takes a blob's from the device's records, or
// from its bytes, which a sync reads anyway for a blob it has no record of. A
// commit is one of the changes as actions, which GitLab puts on whatever the branch has then, and
// can't make follow a given commit. So each file it updates or deletes is checked first: its blob
// on the branch must be the one the sync read, and the action carries the file's last commit,
// which GitLab checks again as it commits. A file another device changed meanwhile gives ABORTED,
// and nothing is committed, as on GitHub. Another device's commits of other files stay under it,
// and the commit says it doesn't follow the head the sync read, so the next sync reads the branch.
// An empty repo takes its first commit as any other. A protected branch, as GitLab makes a project's
// default branch, refuses a Developer's commit, which says so, since the role may push elsewhere.
// The workspace's forks are branches beside it, under a prefix of their own (forks/gitlab.ts), which
// start from the workspace's branch, so an empty repo takes them once the README is in.

import { Code } from '@microquant/contracts/rpc';
import type { StorageRepo } from '@microquant/contracts/storage';
import { base64Encode } from '@bufbuild/protobuf/wire';
import { gitlabProtected, type Fetch } from '../../bundles/git-hosts.ts';
import { DriveError } from '../drive/api.ts';
import type { ForkRefs } from '../folder/sync.ts';
import { GitLabForks } from './forks/gitlab.ts';
import { HostCalls, moved, sha, textOf, type RepoApi, type RepoChanges, type RepoCommit, type RepoFile, type RepoHead, type RepoSession } from './api.ts';

/** Where GitLab's API answers. */
export const GITLAB_API = 'https://gitlab.com/api/v4';

// The access level of a project's Developer, who may push
const DEVELOPER = 30;
// The tree's entries a page, the most GitLab gives
const PAGE = 100;

interface Project {
  default_branch?: string | null;
  empty_repo?: boolean;
  permissions?: { project_access?: { access_level?: number } | null; group_access?: { access_level?: number } | null };
}

/** GitLab's REST API, with the session's token. */
export class GitLabRepos implements RepoApi {
  readonly host = 'gitlab.com' as const;
  readonly refsNeedCommit = true;
  private readonly calls: HostCalls;
  private readonly root: string;

  constructor(session: RepoSession, { fetch, root = GITLAB_API }: { fetch?: Fetch; root?: string } = {}) {
    this.calls = new HostCalls('gitlab.com', session, {
      ...(fetch !== undefined && { fetch }),
      write: async (path, response) =>
        (await gitlabProtected(path, response)) ?? `Your token can't write gitlab.com/${path}: give it the api scope, and at least the Developer role in this project`,
    });
    this.root = root;
  }

  async defaultBranch({ path }: Pick<StorageRepo, 'path'>): Promise<string> {
    const project = await this.project(path);
    const levels = [project.permissions?.project_access?.access_level, project.permissions?.group_access?.access_level].filter((level) => level !== undefined);
    if (levels.length > 0 && Math.max(...levels) < DEVELOPER) {
      throw await this.calls.cantWrite(path);
    }
    return project.default_branch || 'main';
  }

  async ref(repo: StorageRepo): Promise<string | undefined> {
    const branch = await this.json<{ commit?: { id?: string } } | 404>('GET', `${this.base(repo.path)}/repository/branches/${encodeURIComponent(repo.branch)}`, repo.path, undefined, [404]);
    if (branch !== 404) {
      return sha(branch.commit?.id, repo);
    }
    // A branch that isn't there yet in an empty repo is made by the first commit
    if ((await this.project(repo.path)).empty_repo) {
      return undefined;
    }
    throw new DriveError(Code.NOT_FOUND, `gitlab.com/${repo.path} has no branch ${repo.branch} that your token can see`);
  }

  async head(repo: StorageRepo, commit: string): Promise<RepoHead> {
    const base = this.base(repo.path);
    const made = await this.json<{ committed_date?: string }>('GET', `${base}/repository/commits/${commit}`, repo.path);
    const files = new Map<string, RepoFile>();
    // The tree comes 100 entries a page, each page naming the next one, or, where the browser hides
    // that header, followed by another while it's full
    for (let page: number | undefined = 1; page !== undefined; ) {
      const response = await this.calls.send('GET', `${base}/repository/tree?ref=${commit}&recursive=true&per_page=${PAGE}&page=${page}`, repo.path);
      const entries = (await response.json()) as { id: string; path: string; type: string }[];
      for (const { id, path, type } of entries) {
        if (type === 'blob') {
          files.set(path, { sha: id });
        }
      }
      const next = response.headers.get('X-Next-Page');
      page = next === null ? (entries.length === PAGE ? page + 1 : undefined) : next === '' ? undefined : Number(next);
    }
    const time = Date.parse(made.committed_date ?? '');
    return { commit, time: Number.isFinite(time) ? time : 0, files };
  }

  async blob(repo: StorageRepo, blob: string): Promise<Uint8Array> {
    const response = await this.calls.send('GET', `${this.base(repo.path)}/repository/blobs/${blob}/raw`, repo.path);
    return new Uint8Array(await response.arrayBuffer());
  }

  async commit(repo: StorageRepo, parent: RepoHead, changes: RepoChanges, message: string): Promise<RepoCommit> {
    const base = this.base(repo.path);
    const actions: Record<string, unknown>[] = [];
    for (const [path, bytes] of [...changes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      // A file the head didn't have is created, which GitLab refuses where it's there now
      const was = parent.files.get(path)?.sha;
      const now = was === undefined ? undefined : await this.fileOn(repo, path);
      // The branch has the file otherwise than the sync read it
      if (now?.blob !== was) {
        throw moved(repo);
      }
      const last = now === undefined ? {} : { last_commit_id: now.commit };
      if (bytes === null) {
        actions.push({ action: 'delete', file_path: path, ...last });
        continue;
      }
      const text = textOf(bytes);
      actions.push({
        action: now === undefined ? 'create' : 'update', file_path: path, ...last,
        ...(text === undefined ? { content: base64Encode(bytes), encoding: 'base64' } : { content: text, encoding: 'text' }),
      });
    }
    // GitLab answers 400 for an action that no longer fits the branch: a file made, changed or removed meanwhile
    const made = await this.json<{ id?: string; parent_ids?: string[] } | 400>(
      'POST', `${base}/repository/commits`, repo.path, { branch: repo.branch, commit_message: message, actions }, [400],
    );
    if (made === 400) {
      throw moved(repo);
    }
    return { commit: sha(made.id, repo), follows: (made.parent_ids ?? [])[0] === parent.commit };
  }

  /** The branches that keep the forks of the workspace kept on the repo's branch, beside it (forks/gitlab.ts). */
  forks(repo: StorageRepo): ForkRefs {
    return new GitLabForks(this.calls, this.base(repo.path), repo);
  }

  // A file on the branch now: its blob, and the commit that last changed it, or undefined where it isn't there
  private async fileOn(repo: StorageRepo, path: string): Promise<{ blob: string; commit: string } | undefined> {
    const url = `${this.base(repo.path)}/repository/files/${encodeURIComponent(path)}?ref=${encodeURIComponent(repo.branch)}`;
    const head = await this.calls.send('HEAD', url, repo.path, undefined, [404]);
    if (head.status === 404) {
      return undefined;
    }
    const blob = head.headers.get('X-Gitlab-Blob-Id');
    const commit = head.headers.get('X-Gitlab-Last-Commit-Id');
    if (blob !== null && commit !== null) {
      return { blob, commit };
    }
    // Headers the browser didn't let the app read: the file's metadata, with its content, as JSON
    const file = await this.json<{ blob_id?: string; last_commit_id?: string } | 404>('GET', url, repo.path, undefined, [404]);
    return file === 404 ? undefined : { blob: sha(file.blob_id, repo), commit: sha(file.last_commit_id, repo) };
  }

  private project(path: string): Promise<Project> {
    return this.json<Project>('GET', this.base(path), path);
  }

  private base(path: string): string {
    return `${this.root}/projects/${encodeURIComponent(path)}`;
  }

  private json<T>(method: string, url: string, path: string, body?: unknown, allowed: number[] = []): Promise<T> {
    return this.calls.json<T>(method, url, path, body, allowed);
  }
}
