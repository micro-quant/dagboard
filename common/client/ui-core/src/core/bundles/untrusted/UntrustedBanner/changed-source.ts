// What the banner of a workspace dagboard that another import changed reads of it: the bricks it
// uses, what changed, its widgets' files, and the day it was trusted.
import type { DagboardSource, InstalledWidget } from '@microquant/api-core';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import {
  widgetFolder,
  widgetFolderFiles,
} from '@microquant/contracts/widget-packages';
import {
  dateTimeFormat,
  formatList,
  t,
} from '@microquant/model/core/i18n/locale';

import type { TrustFile } from '../TrustDialog.tsx';

// The workspace's bricks a dagboard uses, `_private/<name>`, and those its source recorded, the
// changed first
export function workspaceBricks(
  dagboard: DagboardJson,
  source: DagboardSource,
  prefix: string
): string[] {
  const used = Object.values(dagboard.dag?.nodes ?? {})
    .map((node) => node.function?.functionId)
    .filter((id): id is string => id !== undefined && id.startsWith(prefix));
  const all = [...new Set([...used, ...Object.keys(source.bricks)])].sort();
  return [
    ...all.filter((id) => source.changed.includes(id)),
    ...all.filter((id) => !source.changed.includes(id)),
  ];
}

// What another import changed of a dagboard: the code of its bricks, and its widgets
export function changedText(source: DagboardSource): string {
  const types = source.changedWidgets ?? [];
  return formatList([
    ...(source.changed.length > 0
      ? [t('the code of {bricks}', { bricks: formatList(source.changed) })]
      : []),
    ...(types.length > 0
      ? [
          t('{count, plural, one {the widget} other {the widgets}} {types}', {
            count: types.length,
            types: formatList(types),
          }),
        ]
      : []),
  ]);
}

// The files of the installed widget of a type, as its folder holds them, or what says it's gone
export function typeFiles(type: string, installed: InstalledWidget[]): TrustFile[] {
  const pkg = installed.find(
    ({ pkg }) => pkg?.manifest.widget.subType === type
  )?.pkg;
  if (pkg === undefined) {
    return [
      {
        path: widgetFolder(type),
        kind: 'widget',
        id: type,
        missing: t("This widget isn't installed anymore."),
      },
    ];
  }
  const decoder = new TextDecoder();
  return [...widgetFolderFiles(pkg)].map(([path, bytes]) => ({
    path,
    kind: 'widget',
    id: pkg.manifest.name,
    text: decoder.decode(bytes),
  }));
}

// The widgets' changed files first, then the others, in path order
export const changedFirst = (a: TrustFile, b: TrustFile, changed: string[]) =>
  Number(changed.includes(b.path)) - Number(changed.includes(a.path)) ||
  a.path.localeCompare(b.path);

export const dateText = (ms: number) =>
  dateTimeFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(ms);
