// The workspace's forks as refs of its repo on GitHub, beside its branch (sources/git-fork-refs.ts),
// through GitHub's git data API, which takes refs outside refs/heads/ and refs/tags/, and writes
// trees and commits as they are, so each copy is the one a git server keeps, under the same SHA-1.
//
// A sync lists the refs with one request, which it makes only where its lock or the branch's pins a
// fork. A read takes, for each copy, its commit, its tree, recursive, and each blob not read yet. A
// write takes, for each copy GitHub doesn't have yet, its tree, on the tree of the copy before it,
// with the files that changed, a blob for each binary one, and its commit; GitHub must answer each
// with the SHA-1 the copy has, so a copy it would write otherwise is refused, and the folder keeps
// the forks in its pack instead. Then each ref moves, while it's still where the sync read it, as
// read again: GitHub's API moves one ref at a time, and checks no ref's place but a new one's.
//
// An empty repo takes no ref, so the sync gives its branch the README first (../folder.ts). A repo
// that refuses the refs still, as one whose ruleset takes only branches and tags, answers
// FAILED_PRECONDITION, so the folder keeps the forks in its pack.

import { base64Decode, base64Encode } from '@bufbuild/protobuf/wire';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { StorageRepo } from '@microquant/contracts/storage';
import { pathOf } from '../../../bundles/git-hosts.ts';
import { copiesOwnCommit, FORK_FILE, forkRefs } from '../../../sources/git-fork-refs.ts';
import { objectSha, type PackObject } from '../../../sources/git-pack.ts';
import type { ForkRefs, ForkRefUpdate } from '../../folder/sync.ts';
import { moved, textOf, type HostCalls } from '../api.ts';
import { commitParts, copyChain, readCopies, type CopyCommit, type ReadCopy } from './copies.ts';

// What GitHub answers a write it refuses: 404 for a commit or tree it hasn't, 409 for an empty repo, 422 for the rest
const REFUSED = [404, 409, 422];

/** The forks of the workspace kept on `repo`'s branch, as refs of the repo on GitHub, at `base`, its API's URL. */
export class GitHubForks implements ForkRefs {
  readonly prefix: string;
  private readonly calls: HostCalls;
  private readonly base: string;
  private readonly repo: StorageRepo;
  // The refs as this sync listed them, and moved them since
  private listed: Map<string, string> | undefined;

  constructor(calls: HostCalls, base: string, repo: StorageRepo) {
    this.calls = calls;
    this.base = base;
    this.repo = repo;
    this.prefix = forkRefs(repo.branch);
  }

  async list(): Promise<Map<string, string>> {
    if (this.listed === undefined) {
      // Every ref whose name starts so, of which those directly under the prefix are the forks'
      const refs = await this.calls.json<{ ref?: string; object?: { sha?: string } }[] | 409>(
        'GET', `${this.base}/git/matching-refs/${pathOf(this.prefix.slice('refs/'.length, -1))}`, this.repo.path, undefined, [409],
      );
      this.listed = new Map();
      for (const { ref, object } of refs === 409 ? [] : refs) {
        const name = ref?.startsWith(this.prefix) ? ref.slice(this.prefix.length) : '';
        if (name !== '' && !name.includes('/') && /^[0-9a-f]{40}$/.test(object?.sha ?? '')) {
          this.listed.set(name, object!.sha!);
        }
      }
    }
    return new Map(this.listed);
  }

  async read(tips: readonly string[]): Promise<Map<string, PackObject>> {
    const copies: ReadCopy[] = [];
    const blobs = new Map<string, Uint8Array>();
    const seen = new Set<string>();
    for (const tip of tips) {
      // Each copy back to the first, the one of the repo's commit; one that isn't a copy ends it,
      // so the reader refuses the fork
      for (let at: string | undefined = tip; at !== undefined && !seen.has(at);) {
        seen.add(at);
        const commit: { tree?: { sha?: string }; parents?: { sha?: string }[] } | number = await this.calls.json<{ tree?: { sha?: string }; parents?: { sha?: string }[] } | 404 | 409 | 422>(
          'GET', `${this.base}/git/commits/${at}`, this.repo.path, undefined, REFUSED,
        );
        const tree = typeof commit === 'number' || commit.tree?.sha === undefined ? undefined : await this.calls.json<{ tree?: { path: string; type: string; sha: string }[] }>(
          'GET', `${this.base}/git/trees/${commit.tree.sha}?recursive=1`, this.repo.path,
        );
        const files = (tree?.tree ?? []).filter(({ type }) => type === 'blob');
        const own = files.find(({ path }) => path === FORK_FILE);
        if (typeof commit === 'number' || own === undefined) {
          break;
        }
        const blob = async (sha: string): Promise<Uint8Array> => {
          let bytes = blobs.get(sha);
          if (bytes === undefined) {
            bytes = await this.blob(sha);
            blobs.set(sha, bytes);
          }
          return bytes;
        };
        const fork = await blob(own.sha);
        const others: Uint8Array[] = [];
        for (const { path, sha } of files) {
          if (path !== FORK_FILE) {
            others.push(await blob(sha));
          }
        }
        const parent: string | undefined = commit.parents?.[0]?.sha;
        copies.push({ sha: at, ...(parent !== undefined && { parent }), fork, blobs: others });
        at = copiesOwnCommit(fork) ? parent : undefined;
      }
    }
    return readCopies(copies);
  }

  async write(updates: readonly ForkRefUpdate[], objects: readonly PackObject[]): Promise<void> {
    const all = new Map<string, PackObject>();
    for (const object of objects) {
      all.set(await objectSha(object), object);
    }
    // The copies, each on the one before it, which GitHub has where it's the ref's tip or before it
    const written = new Set<string>();
    for (const { name, from, to } of updates) {
      if (to === undefined) {
        continue;
      }
      const chain = copyChain(all, to, `${this.prefix}${name}`);
      const at = from === undefined ? -1 : chain.findIndex(({ sha }) => sha === from);
      let before = at < 0 ? undefined : chain[at];
      for (const copy of chain.slice(at + 1)) {
        if (!written.has(copy.sha)) {
          await this.writeCopy(copy, before, all);
          written.add(copy.sha);
        }
        before = copy;
      }
    }
    for (const { name, from, to } of updates) {
      const ref = `${this.prefix}${name}`;
      const url = `${this.base}/git/refs/${pathOf(ref.slice('refs/'.length))}`;
      let answer: Response;
      if (from === undefined) {
        answer = await this.calls.send('POST', `${this.base}/git/refs`, this.repo.path, { ref, sha: to }, REFUSED);
        // GitHub answers 422 to a ref that's there already, made meanwhile
        if (!answer.ok && (await this.at(ref)) !== undefined) {
          throw moved(this.repo);
        }
      } else {
        if ((await this.at(ref)) !== from) {
          throw moved(this.repo);
        }
        answer = to === undefined
          ? await this.calls.send('DELETE', url, this.repo.path, undefined, REFUSED)
          : await this.calls.send('PATCH', url, this.repo.path, { sha: to, force: true }, REFUSED);
      }
      if (!answer.ok) {
        throw new RpcError(Code.FAILED_PRECONDITION, `GitHub refused the ref ${ref} of github.com/${this.repo.path}${await said(answer)}`);
      }
      if (to === undefined) {
        this.listed?.delete(name);
      } else {
        this.listed?.set(name, to);
      }
    }
  }

  // Writes a copy's tree and commit, its tree on that of the copy `before` it, which GitHub has
  private async writeCopy(copy: CopyCommit, before: CopyCommit | undefined, objects: ReadonlyMap<string, PackObject>): Promise<void> {
    const where = `github.com/${this.repo.path}`;
    const parts = commitParts(copy.text);
    if (parts === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, `GitHub can't write the copy ${copy.sha} of a fork: its commit has headers GitHub's API doesn't take`);
    }
    const entries: Record<string, unknown>[] = [];
    for (const [path, { mode, sha }] of copy.files) {
      const was = before?.files.get(path);
      if (was?.mode === mode && was.sha === sha) {
        continue;
      }
      const bytes = objects.get(sha)!.bytes;
      const text = textOf(bytes);
      if (text !== undefined) {
        entries.push({ path, mode, type: 'blob', content: text });
        continue;
      }
      const blob = await this.created('git/blobs', { content: base64Encode(bytes), encoding: 'base64' });
      if (blob !== sha) {
        throw new RpcError(Code.FAILED_PRECONDITION, `GitHub wrote the blob ${sha} of a fork's copy as ${blob}, in ${where}`);
      }
      entries.push({ path, mode, type: 'blob', sha });
    }
    for (const path of before?.files.keys() ?? []) {
      if (!copy.files.has(path)) {
        entries.push({ path, mode: before!.files.get(path)!.mode, type: 'blob', sha: null });
      }
    }
    const tree = await this.created('git/trees', { ...(before !== undefined && { base_tree: before.tree }), tree: entries });
    if (tree !== copy.tree) {
      throw new RpcError(Code.FAILED_PRECONDITION, `GitHub wrote the tree ${copy.tree} of a fork's copy as ${tree}, in ${where}`);
    }
    const commit = await this.created('git/commits', { ...parts, tree, parents: copy.parent === undefined ? [] : [copy.parent] });
    if (commit !== copy.sha) {
      throw new RpcError(Code.FAILED_PRECONDITION, `GitHub wrote the commit ${copy.sha} of a fork's copy as ${commit}, in ${where}`);
    }
  }

  // The SHA-1 of the object GitHub made at `path` of `body`, or FAILED_PRECONDITION where it refused
  private async created(path: string, body: unknown): Promise<string> {
    const answer = await this.calls.send('POST', `${this.base}/${path}`, this.repo.path, body, REFUSED);
    if (!answer.ok) {
      throw new RpcError(Code.FAILED_PRECONDITION, `GitHub refused a fork's copy in github.com/${this.repo.path}${await said(answer)}`);
    }
    const { sha } = (await answer.json()) as { sha?: unknown };
    return typeof sha === 'string' ? sha : '';
  }

  // Where a ref is now, or undefined where it isn't there
  private async at(ref: string): Promise<string | undefined> {
    const answer = await this.calls.json<{ ref?: string; object?: { sha?: string } } | 404 | 409>(
      'GET', `${this.base}/git/ref/${pathOf(ref.slice('refs/'.length))}`, this.repo.path, undefined, [404, 409],
    );
    // GitHub answers a ref that isn't there with those its name starts, as matching-refs does
    return typeof answer === 'number' || Array.isArray(answer) || answer.ref !== ref ? undefined : answer.object?.sha;
  }

  private async blob(sha: string): Promise<Uint8Array> {
    const read = await this.calls.json<{ content?: string; encoding?: string }>('GET', `${this.base}/git/blobs/${sha}`, this.repo.path);
    return read.encoding === 'base64' && typeof read.content === 'string' ? base64Decode(read.content.replaceAll('\n', '')) : new Uint8Array();
  }
}

// What a host's refusal says, as `: <message>`, or nothing
export async function said(answer: Response): Promise<string> {
  try {
    const message = String(((await answer.json()) as { message?: unknown } | undefined)?.message ?? '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    return message === '' ? '' : `: ${message}`;
  } catch {
    return '';
  }
}
