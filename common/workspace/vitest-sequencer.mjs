// The Vitest sequencer of the workspace packages: it splits a package's test files into
// --shard's parts by how long each file takes, where Vitest's own splits them by count, which made
// one of the app's two shards half as long again as the other. The times are in test-times.json,
// by path from the repo root: each is the median, over recent CI runs, of the file's time that
// Vitest's reporter prints in CI's logs, which is its tests' own; each file also takes about FILE
// seconds to load and set up. A file the times lack counts as the median of those they have.
// Every shard makes the same split, the longest file first into the part with the least time, so
// each file runs in one shard only. The order within a shard is Vitest's.
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { BaseSequencer } from 'vitest/node';

const ROOT = join(import.meta.dirname, '..', '..');
export const TIMES = join(import.meta.dirname, 'test-times.json');
export const FILE = 0.5;

/**
 * The files of one part, when the files are split into count parts of about the same time.
 * @template T
 * @param {T[]} files
 * @param {(file: T) => string} pathOf the file's path from the repo root, which breaks ties too
 * @param {Record<string, number>} times
 * @param {number} index of the part, from 1
 * @param {number} count
 * @returns {T[]}
 */
export function timedShard(files, pathOf, times, index, count) {
  const known = files.map((file) => times[pathOf(file)]).filter((t) => t !== undefined).sort((a, b) => a - b);
  const fallback = known.length > 0 ? known[Math.floor(known.length / 2)] : 1;
  const loads = Array.from({ length: count }, () => 0);
  /** @type {T[]} */
  const part = [];
  const timed = files.map((file) => ({ file, path: pathOf(file), time: (times[pathOf(file)] ?? fallback) + FILE }));
  timed.sort((a, b) => b.time - a.time || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const { file, time } of timed) {
    const least = loads.indexOf(Math.min(...loads));
    loads[least] += time;
    if (least === index - 1) part.push(file);
  }
  return part;
}

export class TimedSequencer extends BaseSequencer {
  /** @param {import('vitest/node').TestSpecification[]} files */
  async shard(files) {
    const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
    /** @type {Record<string, number>} */
    let times = {};
    try {
      times = JSON.parse(readFileSync(TIMES, 'utf8'));
    } catch {
      // No times: each file counts the same
    }
    return timedShard(files, (spec) => relative(ROOT, spec.moduleId).split(sep).join('/'), times, index, count);
  }
}
