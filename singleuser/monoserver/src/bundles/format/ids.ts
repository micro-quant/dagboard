// The ids a format 1 bundle holds, checked alike as it's written and as it's read, so that what
// writing takes reading takes too: dagboards' and settings' ids, temporary bricks' ids and the
// runtime each names, and a runtime's id as one string to compare and sort by. Each check throws
// INVALID_ARGUMENT, saying `where`.

import { displayText } from '@microquant/contracts/names';
import { isStoredLibraryBrick } from '@microquant/contracts/sources';
import type { FunctionInfo } from '@microquant/contracts/shared/faasd';
import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import { invalid } from '../files.ts';

/**
 * Checks an id the object store keeps as it is: sos trims spaces, so it has none at its ends, and
 * a file name needs whole characters, so it's well-formed Unicode. It must be non-empty too.
 */
export function checkId(id: string, what: string, where = 'the bundle'): void {
  if (id === '' || id !== id.replace(/^ +| +$/g, '')) {
    throw invalid(`${where}: a ${what} id must be non-empty, without spaces at its ends: ${JSON.stringify(id)}`);
  }
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(id)) {
    throw invalid(`${where}: a ${what} id must be well-formed Unicode`);
  }
}

/** Checks a brick's id: only temporary bricks, `_private/<name>`, are copied, and the app's built-ins stay ids in the dagboards. */
export function checkBrickId(id: string, where: string): void {
  if (isStoredLibraryBrick(id)) {
    throw invalid(`${where}: ${displayText(id)} is one of the app's built-in bricks, which bundles name but don't copy`);
  }
  if (!/^_private\/[^/]+$/.test(id)) {
    throw invalid(`${where}: ${JSON.stringify(displayText(id))} isn't a brick id: a bundle's bricks are your own, or the app's built-ins`);
  }
  checkId(id.slice('_private/'.length), 'brick', where);
}

/** Checks that a brick names the runtime it runs in. */
export function checkRuntime(id: string, info: FunctionInfo, where: string): void {
  if (info.metadata?.runtimeEnvId === undefined) {
    throw invalid(`${where}: the brick ${id} has no runtime_env_id`);
  }
}

/** A runtime's id as one string, to compare and sort by. */
export const runtimeKey = (id: RuntimeEnvironmentId | undefined): string => JSON.stringify([id?.org ?? '', id?.bucket ?? '', id?.name ?? '']);
