// The Storage service's Changes stream: what the window hears of the bricks and dagboards that
// change under it, of the sources, the widget packages and the folder's sync.

import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import type { StorageChanges } from '@microquant/contracts/storage';
import { isWidgetObject } from '../../widgets/sources.ts';
import type { FolderDriver } from '../folder/index.ts';
import type { ObjectChange, ObjectStore } from '../object-store.ts';
import { DAGBOARD, PRIVATE_BUCKET } from '../service.ts';
import type { SourceFolders } from './source-folders.ts';

/**
 * The workspace's bricks and dagboards that change under the window, and those of the sources
 * open beside it: those a sync brings in from a folder, and those another tab saves, which the
 * stores hear, and whether another tab changed the sources themselves, or the installed widget
 * packages, their sources or the publishers allowed, or a sync stopped for the user's word, or no
 * longer needs it, until `signal` aborts.
 * The first answer says it listens, and each other names what was heard since the last.
 */
export async function* storageChanges(
  store: ObjectStore, sources: SourceFolders | undefined, folder: FolderDriver | undefined, signal: AbortSignal,
): AsyncGenerator<StorageChanges> {
  const heard = new Set<string>();
  const heardDagboards = new Set<string>();
  let sourcesChanged = false;
  let widgetsChanged = false;
  let statusChanged = false;
  let wake: (() => void) | undefined;
  const hear = (bucket: string, { type, id }: ObjectChange) => {
    const kind = type === FunctionInfoSchema.typeName ? heard : type === DAGBOARD ? heardDagboards : undefined;
    if (kind !== undefined) {
      kind.add(`${bucket}/${id}`);
      wake?.();
    }
  };
  const unhear = store.onChange((change) => {
    if (isWidgetObject(change)) {
      widgetsChanged = true;
      wake?.();
    } else {
      hear(PRIVATE_BUCKET, change);
    }
  });
  const unhearSources = sources?.onChange?.((change) => {
    if ('sources' in change) {
      sourcesChanged = true;
      wake?.();
    } else {
      hear(change.namespace, change);
    }
  });
  const unhearStatus = folder?.onStatus(() => {
    statusChanged = true;
    wake?.();
  });
  const stop = () => wake?.();
  signal.addEventListener('abort', stop);
  try {
    yield { bricks: [], dagboards: [], listening: true };
    while (!signal.aborted) {
      if (heard.size === 0 && heardDagboards.size === 0 && !sourcesChanged && !widgetsChanged && !statusChanged) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
        continue;
      }
      const changes: StorageChanges = {
        bricks: [...heard], dagboards: [...heardDagboards], ...(sourcesChanged ? { sources: true as const } : {}),
        ...(widgetsChanged ? { widgets: true as const } : {}), ...(statusChanged ? { status: true as const } : {}),
      };
      heard.clear();
      heardDagboards.clear();
      sourcesChanged = false;
      widgetsChanged = false;
      statusChanged = false;
      yield changes;
    }
  } finally {
    unhear();
    unhearSources?.();
    unhearStatus?.();
    signal.removeEventListener('abort', stop);
  }
}
