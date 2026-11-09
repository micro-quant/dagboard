// Source drivers in memory, for tests only: folders and public git repos that a test fills,
// each a MemoryStorage that its sources' stores open, so a test sees what the app wrote there.

import type { JsonObject } from '@bufbuild/protobuf';
import { hostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { publishedNamespace, type AddSourceRequest } from '@microquant/contracts/sources';
import type { LocatedSource, SourceConnection, SourceDriver, SourceRecord } from '../../src/sources/index.ts';
import type { LockedEnvironment, RLibraryNeeds } from '../../src/sources/workspace-files.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { MemoryDriver, MemoryStorage } from '../store/memory-driver.ts';

/** A place a fake driver has: what it holds, its library, and whether the app may write there. */
export interface FakePlace {
  storage: MemoryStorage;
  library: string;
  writable: boolean;
  /** Whether it's gone, so opening it fails. */
  gone?: boolean;
  /** The refusal opening it fails with, where it's there. */
  refusal?: Error;
  /** A git repo's commit. */
  commit?: string;
  /** What its library declares in [tool.bricks] packages. */
  packages?: string[];
  /** The environment release its library requires, in [tool.bricks] requires-environment. */
  requiresEnvironment?: string;
  /** What its lock says of the environment it was made in. */
  locked?: LockedEnvironment;
  /** What its R libraries' DESCRIPTIONs require. */
  rLibraries?: RLibraryNeeds[];
}

abstract class FakeDriver implements SourceDriver {
  abstract readonly kind: 'folder' | 'git';
  /** Whether the app may write to its places, unless a test says. */
  protected abstract readonly writable: boolean;
  readonly places = new Map<string, FakePlace>();

  /** A place, by its name or URL, with a store over it to fill. */
  place(
    name: string,
    { library, writable = this.writable, commit, packages, requiresEnvironment, locked, rLibraries }: {
      library: string; writable?: boolean; commit?: string; packages?: string[]; requiresEnvironment?: string; locked?: LockedEnvironment; rLibraries?: RLibraryNeeds[];
    },
  ): ObjectStore {
    const storage = new MemoryStorage();
    this.places.set(name, {
      storage, library, writable, ...(commit !== undefined && { commit }), ...(packages !== undefined && { packages }),
      ...(requiresEnvironment !== undefined && { requiresEnvironment }), ...(locked !== undefined && { locked }), ...(rLibraries !== undefined && { rLibraries }),
    });
    return new ObjectStore({ driver: new MemoryDriver(storage), persist: async () => false });
  }

  abstract locate(request: AddSourceRequest): Promise<LocatedSource>;

  async open(record: SourceRecord): Promise<SourceConnection> {
    const place = this.places.get(String(record.details?.place));
    if (place === undefined || place.gone === true) {
      throw new Error(`${String(record.details?.place)} is gone`);
    }
    if (place.refusal !== undefined) {
      throw place.refusal;
    }
    const store = new ObjectStore({ driver: new MemoryDriver(place.storage), persist: async () => false });
    return {
      store,
      status: async () => ({
        writable: place.writable, lastRead: '2026-10-21T12:00:00.000Z', ...(place.commit !== undefined && { version: place.commit }),
      }),
      close: () => store.close(),
    };
  }

  protected found(name: string): FakePlace {
    const place = this.places.get(name);
    if (place === undefined) {
      throw new RpcError(Code.NOT_FOUND, `${name} isn't there`);
    }
    return place;
  }
}

/** Folders, by their names. */
export class FakeFolders extends FakeDriver {
  readonly kind = 'folder';
  protected readonly writable = true;

  async locate(request: AddSourceRequest): Promise<LocatedSource> {
    const name = request.folder?.name ?? '';
    const place = this.found(name);
    return {
      library: place.library, ...(place.packages !== undefined && { packages: place.packages }),
      ...(place.requiresEnvironment !== undefined && { requiresEnvironment: place.requiresEnvironment }), ...(place.locked !== undefined && { locked: place.locked }),
      ...(place.rLibraries !== undefined && { rLibraries: place.rLibraries }), title: name, location: name, writable: place.writable,
      details: { place: name } satisfies JsonObject,
    };
  }
}

/** Public repos on GitHub or GitLab, by their URLs: read-only, and published. */
export class FakeRepos extends FakeDriver {
  readonly kind = 'git';
  protected readonly writable = false;

  async locate(request: AddSourceRequest): Promise<LocatedSource> {
    const repo = hostedRepo(request.repo ?? '');
    if (repo === undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${request.repo} isn't a repo on GitHub or GitLab`);
    }
    const place = this.found(request.repo!);
    return {
      library: place.library, ...(place.packages !== undefined && { packages: place.packages }),
      ...(place.requiresEnvironment !== undefined && { requiresEnvironment: place.requiresEnvironment }), ...(place.locked !== undefined && { locked: place.locked }),
      ...(place.rLibraries !== undefined && { rLibraries: place.rLibraries }), uri: publishedNamespace(repo), title: repo.path,
      location: `${request.repo}@${request.ref ?? 'main'}`, writable: false,
      details: { place: request.repo! },
    };
  }
}

/** A folder's handle, as the window gives it. */
export const handle = (name: string) => ({ kind: 'directory' as const, name });
