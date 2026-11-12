import type { SourceFileChange } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import type { TrustFile } from '../../bundles/untrusted/TrustDialog.tsx';

/**
 * What a file of the repo layout is, as the trust dialog lists it: a Logic Brick's code, by its
 * path, in either workspace format's package folder, `<library>/` or `logicbricks/python/<library>/`,
 * a dagboard, by its title, or a widget's file, by the widget's type. Undefined for its data files
 * and the files that say what it holds, such as `pyproject.toml`, `settings.json` and `.dagboard/`'s.
 */
export function fileKind(
  path: string
): Pick<TrustFile, 'kind' | 'id'> | undefined {
  const dagboard = /^dagboards\/(.+)\.dgb$/.exec(path);
  if (dagboard) return { kind: 'dagboard', id: dagboard[1]! };
  const widget = /^widgets\/([^/]+)\//.exec(path);
  if (widget) return { kind: 'widget', id: widget[1]! };
  if (path.endsWith('.py') && !/^(?:\.dagboard|data|widgets)\//.test(path)) {
    return { kind: 'brick', id: path };
  }
  return undefined;
}

// A file's change, as its badge says it
const badge = (change: SourceFileChange['change']): string =>
  ({ added: t('new'), changed: t('changed'), removed: t('removed') })[change];

/**
 * A file the update changes, as the trust dialog shows it: its diff. One the user's saves not
 * pushed yet change too is kept as the user's, and its diff is from the user's version. Undefined
 * for one the dialog doesn't list.
 */
export function trustFile(file: SourceFileChange): TrustFile | undefined {
  const kind = fileKind(file.path);
  if (kind === undefined) return undefined;
  return {
    path: file.path,
    ...kind,
    badge: file.kept ? t('kept yours') : badge(file.change),
    ...(file.kept && {
      note: t(
        "You changed it too since you trusted the source, so your workspace keeps your version. This is how the source's differs from yours."
      ),
    }),
    ...(file.diff !== undefined
      ? { text: file.diff }
      : { missing: t('The source has no text of it to show') }),
  };
}
