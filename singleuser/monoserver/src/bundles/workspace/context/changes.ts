// The files an update of a dagboard from outside changes, and a widget's files that differ between
// the workspace's version and the source's.

import type { UpdatedFile } from '@microquant/contracts/bundles';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import type { DataFile } from '../../../store/object-store.ts';
import { unifiedDiff } from '../../diff.ts';
import { compare } from '../../files.ts';
import type { BundleDagboard, BundleFunction } from '../../format.ts';
import { decode, ownWidgetFiles } from '../../repo.ts';
import type { ReadBundle } from './bundle.ts';

// A file an update changes, with what it writes: the source's dagboard, brick or data file, unless
// kept, or a widget, with the files it changes
export type Change = UpdatedFile & {
  dagboard?: BundleDagboard; brick?: BundleFunction; data?: DataFile; widget?: ReadBundle['widgets'][number]; files?: WidgetFileChange[];
};

// One of a widget's files that an update changes
type WidgetFileChange = Pick<UpdatedFile, 'path' | 'change' | 'text' | 'diff'>;

// A widget's files, by path, as text, in `widgets/<type>/`
export const widgetTexts = (pkg: WidgetPackage): Map<string, string> =>
  new Map([...ownWidgetFiles(pkg)].map(([path, bytes]) => [path, decode(path, bytes)]));

// The files of a widget that differ from the workspace's version, `ours`, to the source's, in path order
export function widgetChanges(ours: WidgetPackage | undefined, theirs: WidgetPackage): WidgetFileChange[] {
  const before = ours === undefined ? new Map<string, string>() : widgetTexts(ours);
  const after = widgetTexts(theirs);
  return [...new Set([...before.keys(), ...after.keys()])].sort(compare).flatMap((path) => {
    const [was, is] = [before.get(path), after.get(path)];
    if (was === is) {
      return [];
    }
    const change = was === undefined ? 'added' : is === undefined ? 'removed' : 'changed';
    return [{ path, change, ...(is !== undefined && { text: is }), diff: unifiedDiff(path, was, is) }];
  });
}
