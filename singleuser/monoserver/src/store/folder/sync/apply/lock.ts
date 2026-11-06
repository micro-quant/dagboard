// What the lock a folder's sync writes is made from (apply.ts): the dagboards on either side, which
// choose the libraries' commits the dagboards' files name, and the dagboards, bricks and widgets
// the folder holds once the sync is done, which the lock describes.

import { create } from '@bufbuild/protobuf';
import { gitReferenceText } from '@microquant/contracts/dgb';
import type { PinnedCommit } from '@microquant/contracts/repo-layout';
import { DagboardSchema, type Dagboard } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema, type FunctionMetadata } from '@microquant/contracts/shared/faasd';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import type { BundleFunction } from '../../../../bundles/format.ts';
import { brickPath } from '../../../../bundles/repo.ts';
import { DAGBOARDS, type Local, type Outcome, type Part, type Remote } from '../state.ts';

/**
 * The dagboards that may name a library's commit once the sync is done: at each dagboard's path,
 * the working copy's, which the folder's file will be or names the same bricks as, and the folder's
 * file, which stays where the sync doesn't replace or remove it, or can't. `unread` says whether
 * one of those files is one the sync hasn't read, which names what the last sync's lock gave it.
 */
export function dagboardsKept(
  plan: ReadonlyMap<string, Outcome>, locals: ReadonlyMap<string, Local>, remotes: ReadonlyMap<string, Remote>,
): { dagboards: Dagboard[]; unread: boolean } {
  const dagboards: Dagboard[] = [];
  let unread = false;
  for (const [path, outcome] of plan) {
    if (!path.startsWith(DAGBOARDS) || !path.endsWith('.dgb')) {
      continue;
    }
    const local = outcome === 'none' || outcome === 'record' || outcome === 'push' ? locals.get(path)?.part() : undefined;
    const remote = outcome === 'none' || outcome === 'record' || outcome === 'removeLocal' || outcome === 'forget' ? undefined : remotes.get(path);
    for (const part of [local, remote?.part]) {
      if (part?.kind === 'dagboard') {
        dagboards.push(part.dagboard);
      }
    }
    unread ||= remote !== undefined && remote.part === undefined;
  }
  return { dagboards, unread };
}

/** A dagboard that names one brick of a pinned commit, so the lock counts the commit as pinned. */
export function pinningDagboard({ repo, commit }: PinnedCommit): Dagboard {
  return create(DagboardSchema, { dag: { nodes: { 1: { union: { case: 'function', value: { functionId: gitReferenceText({ repo, commit, path: 'any' }) } } } } } });
}

/** A brick the folder holds, with the metadata the sync brought in for it, if it brought it in. */
export interface HeldBrick {
  name: string;
  code: string;
  metadata?: FunctionMetadata;
}

/**
 * What the lock describes of the parts the folder holds: its dagboards, its bricks, each with the
 * metadata `metadata` has for it where the sync brought it in (`synced`, in the library's folder),
 * and the widgets from outside, with the reference each was installed by, in the parts' order.
 */
export function heldParts(
  held: Iterable<Part>, synced: ReadonlyMap<string, Part>, metadata: ReadonlyMap<string, FunctionMetadata>, library: string,
): { dagboards: Dagboard[]; bricks: HeldBrick[]; widgets: { pkg: WidgetPackage; ref: string }[] } {
  const dagboards: Dagboard[] = [];
  const bricks: HeldBrick[] = [];
  const widgets: { pkg: WidgetPackage; ref: string }[] = [];
  for (const part of held) {
    if (part.kind === 'dagboard') {
      dagboards.push(part.dagboard);
    } else if (part.kind === 'brick') {
      bricks.push({ name: part.name, code: part.code, metadata: synced.has(brickPath(library, part.name)) ? metadata.get(part.name) : undefined });
    } else if (part.kind === 'widget' && part.ref !== undefined) {
      widgets.push({ pkg: part.pkg, ref: part.ref });
    }
  }
  return { dagboards, bricks, widgets };
}

/** The bricks that have metadata, as the temporary bricks the lock is made with. */
export const functionsOf = (bricks: readonly HeldBrick[]): BundleFunction[] => bricks.filter(({ metadata }) => metadata !== undefined)
  .map(({ name, code, metadata }) => ({ id: `_private/${name}`, info: create(FunctionInfoSchema, { code, metadata }) }));
