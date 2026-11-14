// The workspace's forks as branches of its project on GitLab, beside its branch
// (sources/git-fork-refs.ts), through GitLab's REST API.
//
// GitLab's API keeps no ref but a branch or a tag, and the browser can't push to GitLab over git,
// so each fork is the branch `dagboard/forks/<workspace's branch>/<local branch>`, whose prefix
// keeps it apart from the user's own branches. Nor can its API write a tree or a commit as it is: a
// commit is one of files changed on another commit, and makes the branch it names. So each copy is
// a commit of GitLab's own, on the copy before it, and the first on the workspace's branch, which
// it starts from: its tree holds that branch's files, FORK_FILE at the top, and the files the copy
// holds under FORK_FOLDER. Its message is the copy's, with the SHA-1 of the copy it stands for, in
// COPY_TRAILER, and `[skip ci]`, so no pipeline runs for it. The reader reads FORK_FILE and the blobs
// under FORK_FOLDER alone, and goes no further back than the first copy (copies.ts).
//
// A sync lists the branches with one request a hundred, which it makes only where its lock or the
// branch's pins a fork, and names each fork by the copy its branch's commit stands for. A read
// takes, for each copy, its commit, its FORK_FILE, the tree under FORK_FOLDER, a hundred entries a
// request, and each blob not read yet. A write takes a commit a copy: on the branch's commit where
// the fork grew, with FORK_FILE's last commit, which GitLab checks, else on the workspace's branch,
// where a new branch is refused where it's there now, and a branch that moves is read first. A
// branch that goes is read first too, then removed.
//
// An empty project has no branch to start one from, so the sync gives its branch the README first
// (../folder.ts). A project that refuses the branches still, as one that protects them, answers
// FAILED_PRECONDITION, so the folder keeps the forks in its pack.

import { base64Encode } from '@bufbuild/protobuf/wire';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { StorageRepo } from '@microquant/contracts/storage';
import { copiesOwnCommit, FORK_FILE } from '../../../sources/git-fork-refs.ts';
import { objectSha, type PackObject } from '../../../sources/git-pack.ts';
import type { ForkRefs, ForkRefUpdate } from '../../folder/sync.ts';
import { moved, type HostCalls } from '../api.ts';
import { copyChain, readCopies, type CopyCommit, type ReadCopy } from './copies.ts';
import { said } from './github.ts';

/** The folder of a copy's commit on GitLab that holds the files the copy holds. */
export const FORK_FOLDER = '.dagboard-fork';

/** The line of a copy's commit's message on GitLab that names the copy it stands for. */
export const COPY_TRAILER = 'Dagboard-Fork-Copy';

/** The branches of the forks of a workspace kept on `branch`, on GitLab, each the prefix's and its local branch's name. */
export const gitlabForkBranches = (branch: string): string => `dagboard/forks/${branch}/`;

// What GitLab answers a write it refuses: 400 for a change that doesn't fit the branch, or a branch
// that's there, 403 for a protected one, 404 for a branch or commit it hasn't, 409 and 422 for the rest
const REFUSED = [400, 403, 404, 409, 422];
// The entries a page, the most GitLab gives
const PAGE = 100;

// A fork's branch: its commit on GitLab, and the copy it stands for
interface Listed {
  commit: string;
  copy: string;
}

/** The forks of the workspace kept on `repo`'s branch, as branches of its project on GitLab, at `base`, its API's URL. */
export class GitLabForks implements ForkRefs {
  readonly prefix: string;
  private readonly calls: HostCalls;
  private readonly base: string;
  private readonly repo: StorageRepo;
  // The branches as this sync listed them, and moved them since, by fork
  private listed: Map<string, Listed> | undefined;

  constructor(calls: HostCalls, base: string, repo: StorageRepo) {
    this.calls = calls;
    this.base = base;
    this.repo = repo;
    this.prefix = gitlabForkBranches(repo.branch);
  }

  async list(): Promise<Map<string, string>> {
    if (this.listed === undefined) {
      this.listed = new Map();
      for (let page: number | undefined = 1; page !== undefined;) {
        const response = await this.calls.send(
          'GET', `${this.base}/repository/branches?search=${encodeURIComponent(`^${this.prefix}`)}&per_page=${PAGE}&page=${page}`, this.repo.path,
        );
        const branches = (await response.json()) as { name?: string; commit?: { id?: string; message?: string } }[];
        for (const { name: branch, commit } of branches) {
          const name = branch?.startsWith(this.prefix) ? branch.slice(this.prefix.length) : '';
          const id = commit?.id ?? '';
          if (name !== '' && !name.includes('/') && /^[0-9a-f]{40}$/.test(id)) {
            // A commit that stands for no copy is named by its own SHA-1, which no copy has
            this.listed.set(name, { commit: id, copy: copyOf(commit?.message) ?? id });
          }
        }
        const next = response.headers.get('X-Next-Page');
        page = next === null ? (branches.length === PAGE ? page + 1 : undefined) : next === '' ? undefined : Number(next);
      }
    }
    return new Map([...this.listed].map(([name, { copy }]) => [name, copy]));
  }

  async read(tips: readonly string[]): Promise<Map<string, PackObject>> {
    await this.list();
    const copies: ReadCopy[] = [];
    const blobs = new Map<string, Uint8Array>();
    // The copy each commit read stands for
    const read = new Map<string, string>();
    for (const tip of tips) {
      let commit = [...this.listed!.values()].find(({ copy }) => copy === tip)?.commit;
      // The copy read last, whose parent is the one this reads
      let after: ReadCopy | undefined;
      while (commit !== undefined) {
        const known = read.get(commit);
        if (known !== undefined) {
          if (after !== undefined) {
            after.parent = known;
          }
          break;
        }
        const made = await this.calls.json<{ parent_ids?: string[]; message?: string } | 400 | 404>(
          'GET', `${this.base}/repository/commits/${commit}`, this.repo.path, undefined, [400, 404],
        );
        const copy = typeof made === 'number' ? undefined : copyOf(made.message);
        const fork = copy === undefined ? undefined : await this.forkFile(commit);
        // One that isn't a copy ends it, so the reader refuses the fork
        if (typeof made === 'number' || copy === undefined || fork === undefined) {
          break;
        }
        const held: Uint8Array[] = [];
        for (const sha of await this.folderBlobs(commit)) {
          let bytes = blobs.get(sha);
          if (bytes === undefined) {
            const response = await this.calls.send('GET', `${this.base}/repository/blobs/${sha}/raw`, this.repo.path);
            bytes = new Uint8Array(await response.arrayBuffer());
            blobs.set(sha, bytes);
          }
          held.push(bytes);
        }
        const parent = made.parent_ids?.[0];
        const own = copiesOwnCommit(fork);
        // Until the copy before it is read, it names GitLab's commit, which no copy is named by
        const one: ReadCopy = { sha: copy, ...(own && parent !== undefined && { parent }), fork, blobs: held };
        if (after !== undefined) {
          after.parent = copy;
        }
        copies.push(one);
        read.set(commit, copy);
        after = own ? one : undefined;
        commit = own ? parent : undefined;
      }
    }
    return readCopies(copies);
  }

  async write(updates: readonly ForkRefUpdate[], objects: readonly PackObject[]): Promise<void> {
    const listed = this.listed ?? new Map<string, Listed>();
    const all = new Map<string, PackObject>();
    for (const object of objects) {
      all.set(await objectSha(object), object);
    }
    for (const { name, from, to } of updates) {
      const branch = `${this.prefix}${name}`;
      const was = from === undefined ? undefined : listed.get(name)?.commit;
      if (to === undefined) {
        if (was === undefined || (await this.head(branch)) !== was) {
          throw moved(this.repo);
        }
        const answer = await this.calls.send('DELETE', `${this.base}/repository/branches/${encodeURIComponent(branch)}`, this.repo.path, undefined, REFUSED);
        if (!answer.ok) {
          throw await this.refused(branch, answer);
        }
        listed.delete(name);
        continue;
      }
      const chain = copyChain(all, to, branch);
      const at = from === undefined ? -1 : chain.findIndex(({ sha }) => sha === from);
      let before = at < 0 ? undefined : chain[at];
      let commit = before === undefined ? undefined : was;
      if (from !== undefined && (was === undefined || (before === undefined && (await this.head(branch)) !== was))) {
        throw moved(this.repo);
      }
      for (const copy of chain.slice(at + 1)) {
        const body = {
          branch, commit_message: messageOf(copy), actions: actions(copy, before, all, commit),
          // The first starts from the workspace's branch, and replaces a branch the fork had
          ...(before === undefined && { start_branch: this.repo.branch, ...(from !== undefined && { force: true }) }),
        };
        const answer = await this.calls.send('POST', `${this.base}/repository/commits`, this.repo.path, body, REFUSED);
        if (!answer.ok) {
          // A branch made, or moved, meanwhile
          if ((await this.head(branch)) !== (before === undefined ? was : commit)) {
            throw moved(this.repo);
          }
          throw await this.refused(branch, answer);
        }
        const { id } = (await answer.json()) as { id?: unknown };
        commit = typeof id === 'string' ? id : '';
        before = copy;
      }
      listed.set(name, { commit: commit!, copy: to });
    }
  }

  // The branch's commit now, or undefined where it isn't there
  private async head(branch: string): Promise<string | undefined> {
    const answer = await this.calls.json<{ commit?: { id?: string } } | 404>(
      'GET', `${this.base}/repository/branches/${encodeURIComponent(branch)}`, this.repo.path, undefined, [404],
    );
    return answer === 404 ? undefined : answer.commit?.id;
  }

  // FORK_FILE's bytes at a commit, or undefined where it isn't there
  private async forkFile(commit: string): Promise<Uint8Array | undefined> {
    const answer = await this.calls.send('GET', `${this.base}/repository/files/${encodeURIComponent(FORK_FILE)}/raw?ref=${commit}`, this.repo.path, undefined, [404]);
    return answer.status === 404 ? undefined : new Uint8Array(await answer.arrayBuffer());
  }

  // The blobs under FORK_FOLDER at a commit
  private async folderBlobs(commit: string): Promise<string[]> {
    const shas: string[] = [];
    for (let page: number | undefined = 1; page !== undefined;) {
      const response = await this.calls.send('GET', `${this.base}/repository/tree?ref=${commit}&path=${FORK_FOLDER}&recursive=true&per_page=${PAGE}&page=${page}`, this.repo.path, undefined, [404]);
      const entries = response.status === 404 ? [] : (await response.json()) as { id: string; type: string }[];
      shas.push(...entries.filter(({ type }) => type === 'blob').map(({ id }) => id));
      const next = response.headers.get('X-Next-Page');
      page = next === null ? (entries.length === PAGE ? page + 1 : undefined) : next === '' ? undefined : Number(next);
    }
    return shas;
  }

  private async refused(branch: string, answer: Response): Promise<RpcError> {
    return new RpcError(Code.FAILED_PRECONDITION, `GitLab refused the branch ${branch} of gitlab.com/${this.repo.path}${await said(answer)}`);
  }
}

// The copy a commit's message on GitLab says its commit stands for, or undefined
function copyOf(message: string | undefined): string | undefined {
  return [...(message ?? '').matchAll(new RegExp(`^${COPY_TRAILER}: ([0-9a-f]{40})\\s*$`, 'gm'))].at(-1)?.[1];
}

// A copy's commit's message on GitLab: the copy's, which names it, and keeps pipelines from running
function messageOf(copy: CopyCommit): string {
  const message = copy.text.slice(copy.text.indexOf('\n\n') + 2).trimEnd();
  return `${message}\n\n[skip ci]\n${COPY_TRAILER}: ${copy.sha}\n`;
}

// Where a file of a copy goes in its commit on GitLab: FORK_FILE at the top, and the rest under FORK_FOLDER
const placed = (path: string): string => (path === FORK_FILE ? path : `${FORK_FOLDER}/${path}`);

// The actions that make a copy's commit of the one `before` it, whose commit on GitLab, `last`,
// changed FORK_FILE last, which GitLab checks, or of the workspace's branch, which has none of its files
function actions(copy: CopyCommit, before: CopyCommit | undefined, objects: ReadonlyMap<string, PackObject>, last: string | undefined): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const [path, { sha }] of copy.files) {
    const was = before?.files.get(path);
    if (was?.sha === sha) {
      continue;
    }
    out.push({
      action: was === undefined ? 'create' : 'update', file_path: placed(path), content: base64Encode(objects.get(sha)!.bytes), encoding: 'base64',
      ...(path === FORK_FILE && was !== undefined && last !== undefined && { last_commit_id: last }),
    });
  }
  for (const path of before?.files.keys() ?? []) {
    if (!copy.files.has(path)) {
      out.push({ action: 'delete', file_path: placed(path) });
    }
  }
  return out;
}
