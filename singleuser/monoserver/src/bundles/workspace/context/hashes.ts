// The hashes of the workspace's and a source's bricks, widgets and dagboards, and the pins and
// sources that compare them, so an update can tell what changed on either side.

import { toJson } from '@bufbuild/protobuf';
import type { DagboardSource } from '@microquant/contracts/bundles';
import { widgetFilesSha256 } from '@microquant/contracts/widget-packages';
import { DagboardSchema, type Dagboard } from '@microquant/contracts/shared/dagboard';
import { canonicalJson, compare, sha256 } from '../../files.ts';
import { bricksOf, widgetTypesOf, type BundleDagboard } from '../../format.ts';
import {
  changedBricks, changedWidgetFiles, changedWidgets, codeHash, dagboardSource, type SourcePin, type SourceRecord, type Sources, type WidgetHashes,
} from '../../sources.ts';
import type { ReadBundle } from './bundle.ts';

// A temporary brick's id, `_private/<name>`
export const PRIVATE = /^_private\/[^/]+$/;

/** The names of the workspace's bricks a dagboard uses, `<name>` of `_private/<name>`. */
export const workspaceBricks = (dagboard: Dagboard): string[] => bricksOf(dagboard).filter((id) => PRIVATE.test(id)).map((id) => id.slice('_private/'.length));

/** The hashes of the bricks named, those `hashes` has. */
export const pick = (hashes: ReadonlyMap<string, string>, names: string[]): Record<string, string> =>
  Object.fromEntries(names.filter((name) => hashes.has(name)).sort(compare).map((name) => [name, hashes.get(name)!]));

/** A record's `widgets` and `widgetFiles`: the hashes of the installed widgets the dagboard uses, and of their files, by type, as `hashes` gives them, or nothing when it uses none. */
export function widgetsOf(hashes: ReadonlyMap<string, WidgetHashes>, dagboard: Dagboard): Pick<SourceRecord, 'widgets' | 'widgetFiles'> {
  const types = [...new Set(widgetTypesOf(dagboard))].filter((type) => hashes.has(type)).sort(compare);
  return types.length > 0
    ? {
      widgets: Object.fromEntries(types.map((type) => [type, hashes.get(type)!.sha256])),
      widgetFiles: Object.fromEntries(types.map((type) => [type, { ...hashes.get(type)!.files }])),
    }
    : {};
}

/** A dagboard's source as source() answers it: with the bricks and widgets another import changed, as `hashes` and `types` give the workspace's now, and those widgets' files. */
export function sourceOf(
  id: string, record: SourceRecord, dagboard: Dagboard, sources: Sources, hashes: ReadonlyMap<string, string>, types: ReadonlyMap<string, WidgetHashes>,
): DagboardSource {
  const changedTypes = changedWidgets(id, widgetTypesOf(dagboard), sources, types);
  return dagboardSource(id, record, changedBricks(id, workspaceBricks(dagboard), sources, hashes), changedTypes, changedWidgetFiles(record, changedTypes, types));
}

// The hashes of a bundle's bricks' code, by name, of its data files, by path, and of its widgets'
// files, by name, as a pin has them
export interface BundleHashes {
  bricks: Map<string, string>;
  data: Map<string, string>;
  widgets: Map<string, string>;
}

export async function sourceHashes(bundle: Pick<ReadBundle, 'functions' | 'data' | 'widgets'>): Promise<BundleHashes> {
  const bricks = new Map<string, string>();
  for (const { id, info } of bundle.functions) {
    if (PRIVATE.test(id)) {
      bricks.set(id.slice('_private/'.length), await codeHash(info.code));
    }
  }
  return {
    bricks,
    data: new Map(await Promise.all(bundle.data.map(async ({ path, bytes }) => [path, await sha256(bytes)] as const))),
    widgets: new Map(await Promise.all(bundle.widgets.map(async ({ pin, pkg }) => [pin.name, await widgetFilesSha256(pkg)] as const))),
  };
}

/** What a source has of one of its dagboards, for the pin of its source, with the widget packages it carries, if any. */
export async function pinOf(dagboard: BundleDagboard, { bricks, data, widgets }: BundleHashes): Promise<SourcePin> {
  return {
    bricks: pick(bricks, workspaceBricks(dagboard.dagboard)),
    dagboard: await dagboardHash(dagboard),
    data: Object.fromEntries([...data].sort(([a], [b]) => compare(a, b))),
    ...(widgets.size > 0 && { widgets: Object.fromEntries([...widgets].sort(([a], [b]) => compare(a, b))) }),
  };
}

/**
 * A dagboard's SHA-256, in base64, with its description, icon and tags: the same for the same
 * dagboard, as the workspace keeps it and as a source has it.
 */
export function dagboardHash({ dagboard, searchMetadata }: Pick<BundleDagboard, 'dagboard' | 'searchMetadata'>): Promise<string> {
  const singleValue = Object.entries(searchMetadata?.singleValue ?? {}).filter(([, value]) => value !== '');
  const multiValue = Object.entries(searchMetadata?.multiValue ?? {}).filter(([, { items }]) => items.length > 0);
  return sha256(canonicalJson({
    dagboard: toJson(DagboardSchema, dagboard),
    singleValue: Object.fromEntries(singleValue),
    multiValue: Object.fromEntries(multiValue.map(([key, { items }]) => [key, items])),
  }));
}
