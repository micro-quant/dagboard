// A git server by its URL for the tests: git's own upload-pack and receive-pack, in their
// stateless mode as `git http-backend` runs them, over bare repos in a temporary folder, behind a
// fetch that answers as a smart HTTP server at http://localhost:3000 does. It checks a token, when
// it has one, as basic auth's password, refuses pushes to the repos it marks read-only, and lets
// a test change a repo between its requests, as another device's push would.

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { GitServer, StorageRepo } from '@microquant/contracts/storage';
import { Repos, type ReposOptions } from '../../src/store/repo/index.ts';

const ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Elsewhere', GIT_AUTHOR_EMAIL: 'elsewhere@example.com', GIT_COMMITTER_NAME: 'Elsewhere', GIT_COMMITTER_EMAIL: 'elsewhere@example.com',
};
const CONFIG = ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false'];

/** Runs git with `args`, and answers with what it printed. */
export function git(args: string[], input?: Uint8Array, env: Record<string, string> = {}): Buffer {
  return execFileSync('git', [...CONFIG, ...args], { env: { ...ENV, ...env }, input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

const pkt = (line: string) => `${(Buffer.byteLength(line) + 4).toString(16).padStart(4, '0')}${line}`;

export class FakeGitServer {
  readonly host: GitServer = 'http://localhost:3000';
  /** The token it asks for, or none to ask for none. */
  token?: string = 'server-token-1';
  /** The requests it answered, as `<method> <path>`. */
  readonly requests: string[] = [];
  /** Called before each request is answered: a Response answers it instead. */
  before?: (method: string, path: string) => Response | undefined;
  private readonly root = mkdtempSync(join(tmpdir(), 'git-server-'));
  private readonly readOnly = new Set<string>();
  private readonly clock: () => number;

  /** Over `clock`, which the commits it and the app make are dated by, in ms. Default: Date.now. */
  constructor({ clock = () => Date.now() }: { clock?: () => number } = {}) {
    this.clock = clock;
  }

  /** A bare repo at `path`, with these files in one commit on `branch`, or empty. */
  repo(path: string, files?: Record<string, string>, { branch = 'main', readOnly = false }: { branch?: string; readOnly?: boolean } = {}): StorageRepo {
    git(['init', '--quiet', '--bare', '--initial-branch', branch, this.dir(path)]);
    if (readOnly) {
      this.readOnly.add(path);
    }
    const repo: StorageRepo = { host: this.host, path, branch };
    if (files !== undefined) {
      this.commit(repo, 'Start', files);
    }
    return repo;
  }

  /**
   * Commits these files, or removes those that are null, and these symbolic links, each to the
   * path it points to, on the repo's branch, as another device's push does.
   */
  commit(repo: StorageRepo, message: string, files: Record<string, string | Uint8Array | null>, links: Record<string, string> = {}): string {
    const work = mkdtempSync(join(tmpdir(), 'git-work-'));
    try {
      git(['clone', '--quiet', this.dir(repo.path), work]);
      const branches = git(['-C', work, 'branch', '-r']).toString();
      git(['-C', work, 'checkout', '--quiet', ...(branches.includes(`origin/${repo.branch}`) ? [repo.branch] : ['-b', repo.branch])]);
      for (const [path, text] of Object.entries(files)) {
        if (text === null) {
          git(['-C', work, 'rm', '--quiet', path]);
        } else {
          mkdirSync(dirname(join(work, path)), { recursive: true });
          writeFileSync(join(work, path), text);
        }
      }
      for (const [path, target] of Object.entries(links)) {
        mkdirSync(dirname(join(work, path)), { recursive: true });
        symlinkSync(target, join(work, path));
      }
      git(['-C', work, 'add', '--all']);
      const date = `@${Math.floor(this.clock() / 1000)} +0000`;
      git(['-C', work, 'commit', '--quiet', '--message', message], undefined, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      git(['-C', work, 'push', '--quiet', 'origin', repo.branch]);
      return this.head(repo)!;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  /** Tags `commit` as `name`, with a message for an annotated tag. */
  tag(repo: StorageRepo, name: string, commit: string, message?: string): void {
    git(['--git-dir', this.dir(repo.path), 'tag', ...(message === undefined ? [] : ['-a', '-m', message]), name, commit]);
  }

  /** The branch's head commit, or undefined while there's none. */
  head(repo: StorageRepo): string | undefined {
    try {
      return git(['--git-dir', this.dir(repo.path), 'rev-parse', '--verify', '--quiet', `refs/heads/${repo.branch}`]).toString().trim();
    } catch {
      return undefined;
    }
  }

  /** A file's text on the branch, or undefined when it isn't there. */
  text(repo: StorageRepo, path: string): string | undefined {
    try {
      return git(['--git-dir', this.dir(repo.path), 'show', `${repo.branch}:${path}`]).toString();
    } catch {
      return undefined;
    }
  }

  /** The branch's files' paths, sorted. */
  paths(repo: StorageRepo): string[] {
    return git(['--git-dir', this.dir(repo.path), 'ls-tree', '-r', '--name-only', repo.branch]).toString().split('\n').filter(Boolean).sort();
  }

  /** The branch's files, by path. */
  files(repo: StorageRepo): Map<string, Uint8Array> {
    return new Map(this.paths(repo).map((path) => [path, new Uint8Array(git(['--git-dir', this.dir(repo.path), 'show', `${repo.branch}:${path}`]))]));
  }

  /** The repo's refs under `prefix`, with their commits. */
  refs(repo: StorageRepo, prefix: string): Record<string, string> {
    const lines = git(['--git-dir', this.dir(repo.path), 'for-each-ref', '--format=%(refname) %(objectname)', prefix]).toString().split('\n').filter(Boolean);
    return Object.fromEntries(lines.map((line) => line.split(' ') as [string, string]));
  }

  /** Refuses each push that moves a ref under `prefix`, as a server whose hook allows only branches and tags does. */
  refuse(repo: StorageRepo, prefix: string): void {
    const hook = join(this.dir(repo.path), 'hooks', 'pre-receive');
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\nwhile read old new ref; do case "$ref" in ${prefix}*) echo "only branches and tags" >&2; exit 1;; esac; done\n`);
    chmodSync(hook, 0o755);
  }

  /** The branch's commits' subjects, newest first. */
  log(repo: StorageRepo): string[] {
    return git(['--git-dir', this.dir(repo.path), 'log', '--format=%s', repo.branch]).toString().split('\n').filter(Boolean);
  }

  /** What git prints for these arguments in the repo, trimmed. */
  rev(repo: StorageRepo, ...args: string[]): string {
    return git(['--git-dir', this.dir(repo.path), ...args]).toString().trim();
  }

  /** What `git fsck` says is wrong with the repo: nothing, for one whose objects are all whole. */
  fsck(repo: StorageRepo): string {
    return git(['--git-dir', this.dir(repo.path), 'fsck', '--strict', '--no-progress']).toString();
  }

  /** Repos with the server's token given, unless `token` is false. */
  repos(options: ReposOptions & { token?: boolean } = {}): Repos {
    const { token = true, ...rest } = options;
    const repos = new Repos({ serverFetch: this.fetch, now: this.clock, ...rest });
    if (token && this.token !== undefined) {
      repos.setToken(this.host, this.token);
    }
    return repos;
  }

  /** Removes its repos from the disk. */
  close(): void {
    rmSync(this.root, { recursive: true, force: true });
  }

  readonly fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    const { pathname, search } = new URL(url);
    this.requests.push(`${method} ${pathname}${search}`);
    if (!url.startsWith(`${this.host}/`)) {
      throw new TypeError('Failed to fetch');
    }
    const early = this.before?.(method, `${pathname}${search}`);
    if (early !== undefined) {
      return early;
    }
    const headers = new Headers(init.headers);
    if (this.token !== undefined) {
      const auth = headers.get('Authorization') ?? '';
      const password = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString().split(':').slice(1).join(':') : undefined;
      if (password !== this.token) {
        return new Response('Unauthorized', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="git"' } });
      }
    }
    const match = /^\/(.+?)\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(pathname);
    const path = match?.[1];
    if (match === null || path === undefined || !this.exists(path)) {
      return new Response('Not found', { status: 404 });
    }
    const service = match[2] === 'info/refs' ? new URLSearchParams(search).get('service') : match[2];
    if (service !== 'git-upload-pack' && service !== 'git-receive-pack') {
      return new Response('Not found', { status: 404 });
    }
    if (service === 'git-receive-pack' && this.readOnly.has(path)) {
      return new Response('Forbidden', { status: 403 });
    }
    const command = service.slice('git-'.length);
    if (match[2] === 'info/refs') {
      const refs = git([command, '--stateless-rpc', '--advertise-refs', this.dir(path)]);
      const body = Buffer.concat([Buffer.from(`${pkt(`# service=${service}\n`)}0000`), refs]);
      return new Response(body, { headers: { 'Content-Type': `application/x-${service}-advertisement` } });
    }
    const body = init.body instanceof Uint8Array ? init.body : new Uint8Array();
    const answer = git([command, '--stateless-rpc', this.dir(path)], body);
    return new Response(new Uint8Array(answer), { headers: { 'Content-Type': `application/x-${service}-result` } });
  };

  private dir(path: string): string {
    return join(this.root, path);
  }

  private exists(path: string): boolean {
    try {
      git(['--git-dir', this.dir(path), 'rev-parse', '--git-dir']);
      return true;
    } catch {
      return false;
    }
  }
}
