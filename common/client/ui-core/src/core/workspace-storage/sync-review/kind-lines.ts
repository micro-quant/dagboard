// The lines that name a sync's changes, one for each kind they have, as the sync review and the
// Undo last sync note show them.
import type { WorkspaceSyncChange } from '@microquant/api-core';
import { formatList, t } from '@microquant/model/core/i18n/locale';

// The names shown of each kind, before "and N more"
const SHOWN = 8;

const KINDS: readonly WorkspaceSyncChange['kind'][] = [
  'dagboard',
  'brick',
  'widget',
  'data',
  'settings',
];

// How many of a kind, with their names
function kindLine(kind: WorkspaceSyncChange['kind'], names: string[]): string {
  const ids =
    names.length > SHOWN
      ? t('{named} and {more} more', {
          named: formatList(names.slice(0, SHOWN)),
          more: names.length - SHOWN,
        })
      : formatList(names);
  const count = names.length;
  switch (kind) {
    case 'dagboard':
      return t('{count, plural, one {# dagboard} other {# dagboards}}: {ids}', { count, ids });
    case 'brick':
      return t('{count, plural, one {# Logic Brick} other {# Logic Bricks}}: {ids}', { count, ids });
    case 'widget':
      return t('{count, plural, one {# widget} other {# widgets}}: {ids}', { count, ids });
    case 'data':
      return t('{count, plural, one {# data file} other {# data files}}: {ids}', { count, ids });
    case 'settings':
      return t('{count, plural, one {# settings file} other {# settings files}}: {ids}', { count, ids });
  }
}

// A line for each kind the changes have
export function kindLines(changes: readonly WorkspaceSyncChange[]): string[] {
  return KINDS.flatMap((kind) => {
    const names = changes
      .filter((change) => change.kind === kind)
      .map(({ name }) => name);
    return names.length === 0 ? [] : [kindLine(kind, names)];
  });
}
