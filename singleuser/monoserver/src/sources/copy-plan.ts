// The data files that a dagboard's copy from one source into another carries: those the dagboard
// and its own bricks name, each as a copy, the same file the target has already, or a conflict
// with the target's file of the same path, which refuses the copy rather than replace it.

import type { JsonObject } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { CopiedFile } from '@microquant/contracts/sources';
import { sameBytes } from '../bytes.ts';
import { dataPathsIn, namedDataFiles, valueDataPaths } from '../registry/data-files.ts';
import type { DataFile } from '../store/object-store.ts';
import type { OpenSource, Sources } from './sources.ts';

/** The object type bricks are stored as, by name. */
const FUNCTION_INFO = 'mq.faasd.FunctionInfo';

/** A brick's code, or none. */
const code = (object: JsonObject | null): string => (typeof object?.code === 'string' ? object.code : '');

/** The data files a dagboard's copy into `target` carries, and what it finds there. */
export class CopyPlan {
  readonly data: CopiedFile[] = [];
  private readonly files: DataFile[] = [];
  private readonly seen = new Set<string>();
  private readonly sources: Pick<Sources, 'brickId' | 'title'>;
  private readonly target: OpenSource;

  constructor(sources: Pick<Sources, 'brickId' | 'title'>, target: OpenSource) {
    this.sources = sources;
    this.target = target;
  }

  /** The data files that a brick of `source`, by name, names in its code and metadata. */
  async dataOf(source: OpenSource, name: string): Promise<void> {
    let brick: { object: JsonObject | null };
    try {
      brick = await source.store.get(FUNCTION_INFO, name);
    } catch (err) {
      throw err instanceof RpcError && err.code === Code.NOT_FOUND ? new RpcError(Code.NOT_FOUND, `${this.sources.brickId(source, name)} isn't there`) : err;
    }
    const metadata = brick.object?.metadata ?? null;
    await this.named(source, `${code(brick.object)}\n${JSON.stringify(metadata)}`, metadata);
  }

  /**
   * The data files of `source` that `text` names, and that the strings in `values`, such as a
   * dagboard's, name as a brick's inputs do (valueDataPaths).
   */
  async named(source: OpenSource, text: string, values: unknown = null): Promise<void> {
    if (source.namespace === this.target.namespace) {
      return;
    }
    const named = new Set([...dataPathsIn(text), ...valueDataPaths(values)]);
    for (const path of namedDataFiles(named, await source.store.dataPaths())) {
      if (this.seen.has(path)) {
        continue;
      }
      this.seen.add(path);
      const bytes = await source.store.dataFile(path);
      if (bytes === undefined) {
        continue;
      }
      const there = await this.target.store.dataFile(path);
      const state = there === undefined ? 'copy' : sameBytes(there, bytes) ? 'same' : 'conflict';
      this.data.push({ path, state });
      if (state === 'copy') {
        this.files.push({ path, bytes });
      }
    }
  }

  /** Refuses a copy that would replace what the target has. */
  async check(): Promise<void> {
    const files = this.data.filter(({ state }) => state === 'conflict').map(({ path }) => `data/${path}`);
    if (files.length > 0) {
      throw new RpcError(
        Code.ALREADY_EXISTS,
        `${await this.sources.title(this.target.namespace)} has ${files.join(', ')} already, with other contents: rename one of them first`,
      );
    }
  }

  /** The files to write: the data files the target doesn't have. */
  writes(): { data: DataFile[] } {
    return { data: this.files };
  }
}
