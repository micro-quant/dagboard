// What a source's row in Settings' Sources says: its version, why it needs the user, what its
// access lets the app do, and what a built-in library holds.
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { versionText } from '../workspace-sources.ts';

/** What the browser asks before a folder can be written to again. */
export const lapsedText = () =>
  t('The browser asks for access again before it can be written to.');

/** Whether the user added the source, so that it has actions and can be removed. */
export const isAdded = (source: Source): boolean =>
  source.kind !== 'browser' && source.kind !== 'default';

/**
 * The version a source's line shows, or undefined for one read at no version: a default source's
 * is its release's ref, such as a tag, as it is.
 */
export function versionAt(source: Source): string | undefined {
  const { version } = source.status;
  return version === undefined
    ? undefined
    : source.kind === 'default'
      ? version
      : versionText(version);
}

/**
 * Why a source needs the user, as its warning icon says it: the last action's failure first, then
 * the error its read gave, then the browser's asking for access again.
 */
export function attentionText(
  source: Source,
  failed: string | undefined,
  lapsed: boolean
): string | undefined {
  return failed ?? source.status.error ?? (lapsed ? lapsedText() : undefined);
}

/**
 * What the access icon's tooltip says the app may do there: read-write still while the browser
 * asks for the access again, and, for a git source, the branch its saves are pushed to.
 */
export function accessLabel(
  access: Source['access'],
  lapsed: boolean,
  pushesTo: string | undefined
): string {
  return access !== 'read-write'
    ? t('Read-only: save a copy of a dagboard to change it.')
    : lapsed
      ? t('Read-write, once you allow writing again.')
      : pushesTo !== undefined
        ? t('Read-write: saves are committed and pushed to {branch}.', {
            branch: pushesTo,
          })
        : t('Read-write: changes are saved there.');
}

/** What a built-in library holds, for those the app knows. */
export function builtInLine(library: string): string | undefined {
  switch (library) {
    case 'brickutils':
      return t('The core Logic Bricks.');
    case 'examples':
      return t('Example Logic Bricks, and the sample dagboards.');
    case 'rexamples':
      return t('Example Logic Bricks in R, for the R samples.');
    default:
      return undefined;
  }
}
