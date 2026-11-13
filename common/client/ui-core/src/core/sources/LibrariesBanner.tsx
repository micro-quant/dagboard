// The git libraries a dagboard uses. Each commit of a library runs its bricks in Python of their
// own, so a dagboard that uses one library at several commits computes as built, but the workspace
// runs one version of each library, which keeps it lighter to run and its bricks consistent. As the
// dagboard enters edit mode, it checks the versions of every git library it uses, which Replace
// brick… offers too, and a banner over the dagboard names, for each library, the versions it uses
// and a newer tag of the newest, and offers to update the library: to the newer tag, after its
// review, or else to the newest version the dagboard uses, which is trusted already. The update
// moves the open dagboard's bricks in its unsaved changes, mapping those whose inputs or outputs
// change, then checks the workspace's other dagboards that use the library, and moves those that
// pass. Bricks at the user's own commits stay as they are. It shows only once a library's check
// answers, and closes until the dagboard opens again.
import { useMemo, useState } from 'react';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import type { GitVersions } from '@microquant/contracts/sources';
import { formatList, t } from '@microquant/model/core/i18n/locale';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';

import {
  libraryNodes,
  libraryUpgrade,
  versionsInUse,
  type GitVersionOption,
  type VersionInUse,
} from '../../dashboards/edit-mode/node/replace/git-versions.ts';
import {
  useLibraryVersionsModal,
  type LibraryUpdateTo,
} from '../../dashboards/edit-mode/node/replace/useLibraryVersionsModal.tsx';
import { useDagboardContext } from '../../dashboards/providers/DagboardProvider/DagboardProvider.tsx';
import { useViewOnly } from '../../dashboards/providers/ViewOnlyContext.ts';
import useLayoutStore from '../hooks/useLayoutStore.ts';
import { gitRepos, useGitVersionsCheck } from './git-versions-query.ts';

/** A git library the banner names: the versions the dagboard uses, newest first, and a newer tag. */
interface LibraryRow {
  /** The repo, `<host>/<owner>/<repo>`, in lower case. */
  repo: string;
  inUse: VersionInUse[];
  /** The module paths of its bricks at the user's own commits, which stay as they are. */
  own: string[];
  /** The tag past the newest version it uses, to upgrade to. */
  upgrade?: GitVersionOption;
}

/**
 * The git libraries of `nodesById`'s function nodes that the banner names, by `checked`, their
 * versions as checked: each used at several versions, or whose newest has a newer tag. A library
 * whose check hasn't answered, or failed, isn't named.
 */
export function libraryRows(
  nodesById: Readonly<Record<number, NodeType>>,
  checked: ReadonlyMap<string, GitVersions>
): LibraryRow[] {
  return gitRepos(nodesById).flatMap((repo) => {
    const versions = checked.get(repo);
    if (versions === undefined) return [];
    const inUse = versionsInUse(
      libraryNodes(nodesById, repo, versions.local),
      versions
    );
    const own = [
      ...new Set(
        libraryNodes(nodesById, repo)
          .filter(({ git }) => versions.local?.includes(git.commit))
          .map(({ git }) => git.path)
      ),
    ];
    const upgrade = inUse[0] && libraryUpgrade(inUse[0], versions);
    return inUse.length > 1 || upgrade !== undefined
      ? [{ repo, inUse, own, ...(upgrade !== undefined && { upgrade }) }]
      : [];
  });
}

const bricksAt = ({ nodes }: VersionInUse) => [
  ...new Set(nodes.map(({ git }) => git.path)),
];

/** What the banner says of a library: the versions it uses, with the bricks at each, and a newer tag. */
export function libraryRowText({
  repo,
  inUse,
  own,
  upgrade,
}: LibraryRow): string {
  const said: string[] = [];
  if (inUse.length > 1) {
    const at = inUse.map((version) =>
      t('{version} for {bricks}', {
        version: version.name,
        bricks: formatList(bricksAt(version)),
      })
    );
    said.push(
      t('Uses {repo} at {count} versions: {versions}.', {
        repo,
        count: inUse.length,
        versions: at.join('; '),
      })
    );
  }
  if (upgrade !== undefined) {
    const values = {
      repo,
      // An upgrade is to a tag, so it has one
      tag: upgrade.tag ?? upgrade.label,
      major: upgrade.kind === 'major' ? 'yes' : 'no',
      version: inUse[0]!.name,
    };
    said.push(
      inUse.length > 1
        ? t(
            '{tag}{major, select, yes {, a new major version,} other {}} is available, after {version}.',
            values
          )
        : t(
            '{repo} {tag}{major, select, yes {, a new major version,} other {}} is available (you use {version}).',
            values
          )
    );
  }
  if (own.length > 0) {
    said.push(
      t(
        '{bricks} {count, plural, one {runs} other {run}} a change of your own, which stays as it is.',
        { bricks: formatList(own), count: own.length }
      )
    );
  }
  return said.join(' ');
}

/**
 * The banner's heading, by what its rows name: libraries used at several versions only, or an
 * update of one or more.
 */
export function librariesTitle(rows: LibraryRow[]): string {
  const one = rows.length === 1;
  if (rows.every(({ upgrade }) => upgrade === undefined)) {
    return one
      ? t('A library at several versions')
      : t('Libraries at several versions');
  }
  return one ? t('Update available') : t('Updates available');
}

/** The version a library's update goes to: its newer tag, or else the newest version the dagboard uses. */
export function updateTo({ inUse, upgrade }: LibraryRow): LibraryUpdateTo {
  if (upgrade !== undefined) {
    return {
      commit: upgrade.commit,
      ...(upgrade.tag !== undefined && { tag: upgrade.tag }),
      // An upgrade is to a tag, so it has one
      name: upgrade.tag ?? upgrade.label,
    };
  }
  const { commit, tag, name } = inUse[0]!;
  return { commit, ...(tag !== undefined && { tag }), name };
}

function LibraryRowActions({
  row,
  open,
}: {
  row: LibraryRow;
  open: (repo: string, update: LibraryUpdateTo) => void;
}) {
  const to = updateTo(row);
  return (
    <Group gap="xs">
      <Button
        size="xs"
        variant="default"
        data-testid="libraries-update"
        onClick={() => open(row.repo, to)}
      >
        {t('Update to {version}', { version: to.name })}
      </Button>
    </Group>
  );
}

export function LibrariesBanner() {
  const nodesById = useDagboardContext((s) => s.nodesById);
  const editing = useLayoutStore((s) => s.dashboardEditMode !== undefined);
  const viewOnly = useViewOnly();
  const [closed, setClosed] = useState(false);
  const repos = useMemo(() => gitRepos(nodesById), [nodesById]);
  const checked = useGitVersionsCheck(viewOnly ? [] : repos);
  const open = useLibraryVersionsModal();
  const rows = libraryRows(nodesById, checked);
  if (closed || !editing || viewOnly || rows.length === 0) return null;
  const misaligned = rows.some(({ inUse }) => inUse.length > 1);
  return (
    <Alert
      color={misaligned ? 'yellow' : 'blue'}
      radius={0}
      title={librariesTitle(rows)}
      withCloseButton
      closeButtonLabel={t('Close')}
      onClose={() => setClosed(true)}
      data-testid="libraries-banner"
      className="display-none-during-browser-print"
    >
      <Stack gap="xs">
        {rows.map((row) => (
          <Stack
            key={row.repo}
            gap={4}
            data-testid="library-row"
            data-repo={row.repo}
          >
            <Text size="sm">{libraryRowText(row)}</Text>
            <LibraryRowActions row={row} open={open} />
          </Stack>
        ))}
        {misaligned && (
          <Text size="sm" c="dimmed">
            {t(
              'Each version runs in a Python of its own: one version runs faster, and keeps the bricks consistent.'
            )}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}
