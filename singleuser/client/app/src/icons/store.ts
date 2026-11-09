// The icons the app can draw, in the storage of Iconify's offline Icon: the subset that
// the code names (subset.json, from vite/icon-subset.ts), microQuant's own (ui-kit's mq set),
// and all of Tabler's once something asks for them. Nothing is fetched from another origin or kept
// in the browser's storage.
import { addCollection, type IconifyJSON } from '@iconify/react/offline';
import { MQ_ICONS } from '@microquant/ui-kit/core/icons/brick-icons.ts';
import SUBSET from './subset.json';

/** What a name the app lacks draws: the default dagboard icon, as the dagboard converter has it. */
export const FALLBACK_ICON = 'tabler:layout-dashboard';

const names = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function changed() {
  version++;
  listeners.forEach((listener) => listener());
}

/** Adds a set's icons and aliases under `prefix:name`, and Tabler's under `tabler-name` too, as some of the code writes them. */
function addIcons(set: IconifyJSON) {
  addCollection(set);
  const tabler = set.prefix === 'tabler';
  if (tabler) addCollection(set, 'tabler-');
  for (const name of [...Object.keys(set.icons), ...Object.keys(set.aliases ?? {})]) {
    names.add(`${set.prefix}:${name}`);
    if (tabler) names.add(`tabler-${name}`);
  }
  changed();
}

[...(SUBSET as unknown as IconifyJSON[]), MQ_ICONS].forEach(addIcons);

/** Whether the app can draw `name` now. */
export const hasIcon = (name: string): boolean => names.has(name);

/** Whether `name` is one of Tabler's, which the full set may have. */
export const isTablerName = (name: string): boolean => name.startsWith('tabler:') || name.startsWith('tabler-');

/** Calls `listener` when icons are added or Tabler's state changes, for useSyncExternalStore. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A number that changes with what `subscribe` reports, for useSyncExternalStore. */
export const iconsVersion = (): number => version;

let tabler: Promise<IconifyJSON> | undefined;
let tablerState: 'not loaded' | 'loading' | 'loaded' | 'failed' = 'not loaded';

/** Whether all of Tabler's icons are loaded, loading, or failed to load. */
export const tablerLoadState = () => tablerState;

/** Loads all of Tabler's icons, in a chunk of their own, and adds them. After a failure, the next call tries again. */
export function loadTabler(): Promise<IconifyJSON> {
  if (tabler === undefined) {
    tablerState = 'loading';
    tabler = import('@iconify-json/tabler/icons.json').then(
      ({ default: set }) => {
        tablerState = 'loaded';
        addIcons(set as IconifyJSON);
        return set as IconifyJSON;
      },
      (error: unknown) => {
        tabler = undefined;
        tablerState = 'failed';
        changed();
        throw error;
      },
    );
  }
  return tabler;
}
