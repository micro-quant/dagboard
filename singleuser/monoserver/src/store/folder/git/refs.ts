// The repo's refs, as git last left them: the branch HEAD names, or the commit a detached HEAD is
// at, the commit each ref names, loose or packed, the refs under a prefix, such as the forks' that
// the app keeps beside the branch (../forks.ts), and, from the config (config.ts), the remote the
// branch pushes to and the commit that remote had of it when git last pushed or fetched.
// GitRefReader builds on GitObjectReader (objects.ts), for its reads of the `.git` folder's files.

import { bytesOf, named, type FolderHandle } from '../handles.ts';
import { parseConfig } from './config.ts';
import { GitObjectReader } from './objects.ts';

/** The repo, as git last left it. */
interface GitState {
  /** The branch HEAD names, or undefined when HEAD is detached. */
  branch?: string;
  /** The commit HEAD is at, or undefined before the first commit. */
  head?: string;
  /** The remote the branch pushes to, by its name, with its URL, as the config gives them. */
  remote?: { name: string; url: string };
  /** The commit of the branch that remote had when git last pushed or fetched, if any. */
  pushed?: string;
  /** Whether the config names the branch's upstream, `branch.<name>.remote` and `.merge`, which `git push -u` sets. */
  upstream?: true;
}

const HEX = /^[0-9a-f]{40}$/;

export abstract class GitRefReader extends GitObjectReader {
  /** The branch, its commit, its remote and what the remote has of it. */
  async state(): Promise<GitState> {
    const head = (await this.text('HEAD'))?.trim();
    if (head === undefined) {
      return {};
    }
    if (HEX.test(head)) {
      return { head };
    }
    const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
    if (ref === undefined || !ref.startsWith('refs/heads/')) {
      return {};
    }
    const branch = ref.slice('refs/heads/'.length);
    const config = parseConfig((await this.text('config')) ?? '');
    const upstream = config.get(`branch "${branch}"`);
    const remoteName = upstream?.get('remote') ?? (config.has('remote "origin"') ? 'origin' : undefined);
    const url = remoteName === undefined ? undefined : config.get(`remote "${remoteName}"`)?.get('url');
    const merge = upstream?.get('merge') ?? ref;
    const pushed = remoteName === undefined || url === undefined || !merge.startsWith('refs/heads/')
      ? undefined
      : await this.resolve(`refs/remotes/${remoteName}/${merge.slice('refs/heads/'.length)}`);
    const commit = await this.resolve(ref);
    return {
      branch,
      ...(commit !== undefined && { head: commit }),
      ...(remoteName !== undefined && url !== undefined && { remote: { name: remoteName, url } }),
      ...(pushed !== undefined && { pushed }),
      ...(upstream?.has('remote') === true && upstream.has('merge') && { upstream: true }),
    };
  }

  /**
   * The refs whose names start with `prefix`, which ends with `/`, each by the rest of its name,
   * with the object it names: loose, under the folder of that name, and packed, a loose ref first.
   */
  async refsUnder(prefix: string): Promise<Map<string, string>> {
    const refs = new Map<string, string>();
    for (const line of ((await this.text('packed-refs')) ?? '').split('\n')) {
      const [id, name] = line.trim().split(/\s+/);
      if (name?.startsWith(prefix) === true && id !== undefined && HEX.test(id)) {
        refs.set(name.slice(prefix.length), id);
      }
    }
    const walk = async (dir: FolderHandle, path: string) => {
      for await (const handle of dir.values()) {
        if (handle.kind === 'directory') {
          await walk(handle, `${path}${handle.name}/`);
        } else if (!handle.name.endsWith('.lock')) {
          const id = new TextDecoder().decode(await bytesOf(handle)).trim();
          if (HEX.test(id)) {
            refs.set(`${path}${handle.name}`, id);
          }
        }
      }
    };
    let dir = this.dir;
    try {
      for (const part of prefix.split('/').slice(0, -1)) {
        dir = await dir.getDirectoryHandle(part);
      }
    } catch (err) {
      if (named(err, 'NotFoundError') || named(err, 'TypeMismatchError')) {
        return refs;
      }
      throw err;
    }
    await walk(dir, '');
    return refs;
  }

  /** The commit or ref a ref names, loose or packed, following symbolic refs, or undefined where there's no such ref. */
  async resolve(ref: string, depth = 0): Promise<string | undefined> {
    const loose = (await this.text(ref))?.trim();
    if (loose !== undefined) {
      if (HEX.test(loose)) {
        return loose;
      }
      const target = /^ref:\s*(\S+)$/.exec(loose)?.[1];
      return target !== undefined && depth < 5 ? this.resolve(target, depth + 1) : undefined;
    }
    for (const line of ((await this.text('packed-refs')) ?? '').split('\n')) {
      const [id, name] = line.trim().split(/\s+/);
      if (name === ref && id !== undefined && HEX.test(id)) {
        return id;
      }
    }
    return undefined;
  }
}
