// The sources of bricks and dagboards side by side, for a backend with them: the list,
// which Settings' Sources shows, and what adding, changing or removing one refreshes, since a
// source's bricks and dagboards come and go with it.
import type { WorkspaceSources } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import {
  BROWSER_BUCKET,
  BROWSER_NAMESPACE,
  type ListSourcesResponse,
  type Source,
  type SourceKind,
} from '@microquant/contracts/sources';
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { refreshImported } from '../bundles/imported-queries.ts';

export const WORKSPACE_SOURCES_KEY = ['workspace-sources'];

/** The sources, the browser workspace first, and the kinds the user may add, for a backend with them. */
export function useWorkspaceSources() {
  const { workspaceSources } = useBackend();
  return useQuery({
    queryKey: WORKSPACE_SOURCES_KEY,
    queryFn: () => workspaceSources!.list(),
    enabled: workspaceSources !== undefined,
    // Each render, so it follows the language chosen
    select: (listed) => withBrowserTitle(listed),
  });
}

/**
 * The sources with the browser workspace's title in the language chosen: the monoserver
 * names it in English, for its own messages.
 */
function withBrowserTitle(listed: ListSourcesResponse): ListSourcesResponse {
  return {
    ...listed,
    sources: listed.sources.map((source) =>
      source.kind === 'browser' ? { ...source, title: t('Workspace') } : source
    ),
  };
}

/**
 * The source whose dagboards and bricks are in `bucket`, once the sources are read: the browser
 * workspace's for the private bucket, and any other's for its namespace, or a default source's for
 * one of its libraries, whose bricks are `<library>/<module.path>`, such as the samples' R library.
 * Undefined where the backend has no sources, and for a bucket no source has.
 */
export function sourceOfBucket(
  bucket: string,
  sources: readonly Source[] | undefined
): Source | undefined {
  const namespace = bucket === BROWSER_BUCKET ? BROWSER_NAMESPACE : bucket;
  return (
    sources?.find((source) => source.namespace === namespace) ??
    sources?.find(
      (source) =>
        source.kind === 'default' && source.libraries?.includes(namespace)
    )
  );
}

/**
 * The app's libraries, by name, from `listed`, the sources: the built-in ones and the default
 * sources' libraries.
 */
export function appLibraries(listed: ListSourcesResponse): string[] {
  return [
    ...(listed.builtIn ?? []).map(({ library }) => library),
    ...listed.sources
      .filter((source) => source.kind === 'default')
      .flatMap((source) => source.libraries ?? [source.library]),
  ];
}

/**
 * Items, such as dagboards, grouped by the source their bucket is, in the order the sources are
 * listed, the browser workspace's first, and then those of buckets no source has, by name. Each
 * group has its source's title, or its bucket's name.
 */
export function groupBySource<T>(
  items: readonly T[],
  bucketOf: (item: T) => string,
  sources: readonly Source[] | undefined
): { bucket: string; title: string; items: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const bucket = bucketOf(item);
    groups.set(bucket, [...(groups.get(bucket) ?? []), item]);
  }
  const order = (bucket: string): number => {
    const source = sourceOfBucket(bucket, sources);
    return source === undefined ? Infinity : sources!.indexOf(source);
  };
  return [...groups]
    .map(([bucket, grouped]) => ({
      bucket,
      title: sourceOfBucket(bucket, sources)?.title ?? bucket,
      items: grouped,
    }))
    .sort(
      (a, b) =>
        order(a.bucket) - order(b.bucket) || a.bucket.localeCompare(b.bucket)
    );
}

/**
 * Reads the sources again, and what their bricks and dagboards show in, after a source was added,
 * changed or removed.
 */
export function refreshSources(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: WORKSPACE_SOURCES_KEY });
  refreshImported(queryClient);
}

/** The backend's sources port, with what a change refreshes. */
export function useSourceChanges(): {
  sources: WorkspaceSources | undefined;
  refresh: () => void;
} {
  const { workspaceSources } = useBackend();
  const queryClient = useQueryClient();
  return {
    sources: workspaceSources,
    refresh: () => refreshSources(queryClient),
  };
}

const KINDS: Record<SourceKind, () => string> = {
  browser: () => t('This browser'),
  folder: () => t('Folder'),
  cloud: () => t('Cloud folder'),
  git: () => t('Git repo'),
  default: () => t('Default'),
};

/** What a source's kind is called. */
export const kindText = (kind: SourceKind): string => KINDS[kind]();

/** What a source's row says of where it is and what the app may do there. */
export function whereText(source: Source): string {
  const parts = [kindText(source.kind)];
  if (source.location !== undefined && source.location !== source.title) {
    parts.push(source.location);
  }
  parts.push(source.access === 'read-write' ? t('read-write') : t('read-only'));
  return parts.join(' · ');
}

/** What a local git clone's status says of its branch and its uncommitted files, or undefined for a source that isn't one. */
export function cloneText({ status }: Source): string | undefined {
  if (status.branch === undefined && status.uncommitted === undefined) {
    return undefined;
  }
  const changed = status.uncommitted?.length ?? 0;
  return status.branch === undefined
    ? t(
        'A git clone, with HEAD detached: {changed, plural, =0 {every file is committed} one {# file to commit with your git} other {# files to commit with your git}}.',
        { changed }
      )
    : t(
        'On branch {branch}: {changed, plural, =0 {every file is committed} one {# file to commit with your git} other {# files to commit with your git}}.',
        { branch: status.branch, changed }
      );
}

// A commit's full sha, which pins a git source
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** What a source's version is called, such as a git source's `commit 1a2b3c4`, or undefined for one that isn't a commit, such as a digest of its files. */
export const versionText = (version: string): string | undefined =>
  COMMIT.test(version)
    ? t('commit {commit}', { commit: version.slice(0, 7) })
    : undefined;

/**
 * Whether the browser no longer lets the app write to a folder source that's read-write, as after
 * a reload, so a click can allow it again.
 */
export const mayAllowAgain = (source: Source): boolean =>
  source.kind === 'folder' &&
  source.access === 'read-write' &&
  !source.status.writable &&
  source.handle !== undefined &&
  source.status.error === undefined;

/**
 * Whether the window can ask the browser to let the app use a folder source again: one whose write
 * access lapsed (mayAllowAgain), or one the browser asks again for before the app may read it, as a
 * read-only folder after a reload.
 */
export const mayAllowAccess = (source: Source): boolean =>
  mayAllowAgain(source) ||
  (source.kind === 'folder' &&
    source.handle !== undefined &&
    source.status.asksAccess === true);

/** What the app says of a private repo's source. */
export const privateText = (): string =>
  t(
    'A private repo, read with your token. A dagboard you share that uses its Logic Bricks carries their code.'
  );
