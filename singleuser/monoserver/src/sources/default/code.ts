// The library code the app runs with its default sources (default.ts): the bricks the registry lists,
// and the packages and R libraries every worker gets with Start. It follows the workspace's default
// sources, which the user may remove, add back or move to another release, so it changes while the
// app runs: the registry reads the bricks again (LiveLibraryBricks), and each pool has new workers
// take the new packages (WorkerPool.restart).

import type { PackageFile, RLibrary } from '@microquant/contracts/runtime-worker';
import type { LibraryBrick, LiveLibraryBricks } from '../../registry/registry.ts';

/** The default sources' libraries as the app runs them: their bricks, the Python ones' packages, which every Python worker imports, and the R ones, which every R worker attaches. */
export interface DefaultLibraryCode {
  bricks: LibraryBrick[];
  packages: PackageFile[];
  rLibraries: RLibrary[];
}

/**
 * The app's library code: the bricks of the libraries no default source holds, `assets`', the
 * runtime's, and the code of the default sources the workspace has now, which set() replaces.
 * Until the first set() or settle(), a worker's packages wait, so the first worker gets them.
 */
export class LibraryCode implements LiveLibraryBricks {
  private readonly assets: readonly LibraryBrick[];
  private current: DefaultLibraryCode = { bricks: [], packages: [], rLibraries: [] };
  private listed: readonly LibraryBrick[];
  private readonly listeners = new Set<() => void>();
  private settled!: () => void;
  /** Settles once the workspace's default sources were first read, or couldn't be. */
  readonly ready: Promise<void>;

  /** @param assets the bricks of the libraries no default source holds */
  constructor(assets: readonly LibraryBrick[] = []) {
    this.assets = assets;
    this.listed = assets;
    this.ready = new Promise((resolve) => {
      this.settled = resolve;
    });
  }

  bricks(): readonly LibraryBrick[] {
    return this.listed;
  }

  /** The default sources' Python packages, once they were first read. */
  async packages(): Promise<readonly PackageFile[]> {
    await this.ready;
    return this.current.packages;
  }

  /** The default sources' R libraries, once they were first read. */
  async rLibraries(): Promise<readonly RLibrary[]> {
    await this.ready;
    return this.current.rLibraries;
  }

  /** The default sources' code now, which replaces what it had, and is the first read's. */
  set(code: DefaultLibraryCode): void {
    this.current = code;
    this.listed = [...this.assets, ...code.bricks];
    this.settled();
    this.listeners.forEach((listener) => listener());
  }

  /** Says the first read is over, without code, as when no default source could be read. */
  settle(): void {
    this.settled();
  }

  /** Calls `listener` after each set(). Returns the unsubscribe. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
