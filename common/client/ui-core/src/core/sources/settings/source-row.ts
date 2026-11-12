// What a source's row in Settings' Sources says: its version, why it needs the user, what its
// access lets the app do, and what a built-in library holds.
import type { Source, SourceTokenAsk } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { hostTokenInfo } from '../../bundles/share-repo.ts';
import { versionText } from '../workspace-sources.ts';

/** What the browser asks before a folder can be written to again. */
export const lapsedText = () =>
  t('The browser asks for access again before it can be written to.');

/** Whether the source is the workspace's to change, one the user added or a default source, so that it has actions and can be removed. */
export const isAdded = (source: Source): boolean => source.kind !== 'browser';

/** The version a source's line shows, such as a git source's `commit 1a2b3c4`, or undefined for one read at no version. */
export function versionAt(source: Source): string | undefined {
  const { version } = source.status;
  return version === undefined ? undefined : versionText(version);
}

/**
 * Why a git source asks for the user's token for its host, and what to do, or, with `own`, for the
 * token of its own that it uses in place of the host's.
 */
export function tokenText(ask: SourceTokenAsk, own = false): string {
  const host = hostTokenInfo(ask.host).label;
  if (own && (ask.refused || ask.unseen)) {
    return ask.refused
      ? t(
          "{host} refused this source's own token: it may be wrong or expired. Paste a new one, then choose Replace token.",
          { host }
        )
      : t(
          "This source's own token may not see its repo yet: a token for an organization may wait on the organization's approval, or the token may have no access to this repo. Paste a new one, then choose Replace token, or choose Forget token to use your {host} token.",
          { host }
        );
  }
  return ask.refused
    ? t(
        '{host} refused your token: it may be wrong or expired. Paste a new one, then choose Replace token.',
        { host }
      )
    : ask.unseen
      ? t(
          "Your {host} token may not see this repo yet: a token for an organization may wait on the organization's approval, or the token may have no access to this repo. Paste a new one, then choose Replace token, or choose Remove token.",
          { host }
        )
      : ask.to === 'push'
        ? t('Give your {host} token to push the saves made here.', { host })
        : t('Give your {host} token to read this private repo.', { host });
}

/**
 * Why a source needs the user, as its warning icon says it: the last action's failure first, then
 * the error its read gave, then the token it asks for, its own with `own`, then the browser's asking
 * for access again.
 */
export function attentionText(
  source: Source,
  failed: string | undefined,
  lapsed: boolean,
  own = false
): string | undefined {
  const { error, askToken } = source.status;
  return (
    failed ??
    error ??
    (askToken !== undefined ? tokenText(askToken, own) : undefined) ??
    (lapsed ? lapsedText() : undefined)
  );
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
