// Add a source's rules: whether the place picked names its source, the request the form adds,
// whether its preview shows, and the one its preview confirms, what the dialog says where it can add from no place, and what a
// failed preview or add says.
import { errorInfoOfRejection } from '@microquant/api-core';
import {
  isLocalName,
  NOT_A_WORKSPACE,
  SOURCES_ERROR_DOMAIN,
  type AddSourceRequest,
  type SourcePreview,
} from '@microquant/contracts/sources';
import { UNNAMED_LIBRARY } from '@microquant/contracts/repo-layout';
import { t } from '@microquant/model/core/i18n/locale';

import { rejectionMessage } from '../../backend/errors.ts';
import type { LocatedRequest, SourcePlace } from '../source-places.ts';

/** How the source is named: by its URI where it's published, else by the name the user typed, if any. */
interface SourceNaming {
  /** Published, as a repo is, so the dialog asks for no name. */
  published: boolean;
  /** A local source the user typed a name for. */
  named: boolean;
  /** What's wrong with the name typed. Default: nothing. */
  nameError?: string;
}

/**
 * How the place picked names its source, with the name typed. A repo is named by its URI. Where
 * `unnamedLibrary`, the source's library still has the name every workspace's has until it's
 * named, `workspace`, which can't tell it from other workspaces', so a local source takes a name.
 */
export function sourceNaming(
  kind: SourcePlace['kind'] | undefined,
  name: string,
  unnamedLibrary = false
): SourceNaming {
  const published = kind === 'git';
  const named = !published && name.trim() !== '';
  const nameError =
    named && !isLocalName(name.trim())
      ? t(
          'Use lower-case letters, digits and -, starting with a letter or digit.'
        )
      : !published && !named && unnamedLibrary
        ? t(
            "Its library is still called workspace, as every workspace's is until it's named: give the source a name."
          )
        : undefined;
  return { published, named, nameError };
}

/** Whether a source's preview says its library still has the name every workspace's has until it's named. */
export const unnamedLibrary = (preview: SourcePreview | undefined): boolean =>
  preview?.library === UNNAMED_LIBRARY;

/** The source the form asks for: where the place says, with the name and title typed, trimmed. */
export function askedRequest(
  request: LocatedRequest,
  { named, name, title }: { named: boolean; name: string; title: string }
): AddSourceRequest {
  return {
    ...request,
    ...(named && { name: name.trim() }),
    ...(title.trim() && { title: title.trim() }),
  };
}

/**
 * The source its preview showed, as the user confirms it: accepting the differences that block it,
 * and adding the packages the user kept of its fixes to the workspace's pyenv.json.
 */
export function acceptedRequest(
  asked: AddSourceRequest,
  preview: SourcePreview,
  addPackages: readonly string[] = []
): AddSourceRequest {
  return {
    ...asked,
    ...(preview.blocked && { acceptDifferences: true }),
    ...(addPackages.length > 0 && { addPackages: [...addPackages] }),
  };
}

/** Whether the dialog shows a source's preview before adding it: where its environment differs, or it offers the workspace's pyenv.json packages. */
export const showsPreview = (preview: SourcePreview | undefined): boolean =>
  preview !== undefined &&
  (preview.differences.length > 0 || (preview.fixes?.length ?? 0) > 0);

/** What the dialog says where it can add from no place: while it reads the kinds, or why there are none. */
export function noPlacesText({
  reading,
  kinds,
  canPickFolder,
}: {
  reading: boolean;
  kinds: readonly AddSourceRequest['kind'][];
  canPickFolder: boolean;
}): string {
  return reading
    ? t('Reading the sources…')
    : kinds.includes('folder') && !canPickFolder
      ? t(
          "This browser can't pick folders. Use Chrome or Edge on a computer to add a source."
        )
      : t("Sources can't be added here yet.");
}

/** What a failed preview or add says: a place that isn't a workspace in the user's language, and else the backend's message. */
export async function failureOf(
  error: unknown,
  kind: AddSourceRequest['kind']
): Promise<string[]> {
  const info = await errorInfoOfRejection(error);
  if (
    info?.domain === SOURCES_ERROR_DOMAIN &&
    info.reason === NOT_A_WORKSPACE
  ) {
    return [
      kind === 'git'
        ? t("This repo isn't a dagboard workspace.")
        : t("This folder isn't a dagboard workspace."),
      t(
        'A source holds a workspace already: a .dagboard/lock.json, a pyproject.toml with [tool.bricks], a settings.json, or dagboards in dagboards/. Convert plain Python code into a dagboard instead.'
      ),
    ];
  }
  return [await rejectionMessage(error)];
}
