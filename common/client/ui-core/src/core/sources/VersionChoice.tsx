// The choice a dagboard brought into the workspace asks for, where it uses a git library at another
// version than the workspace runs, and its check at the workspace's version failed: its Logic
// Bricks' inputs and outputs, then its results. The workspace runs one version of each library, so
// the user either updates the workspace's library to the dagboard's version, which then checks the
// workspace's other dagboards that use the library, or leaves the dagboard in its source, where it
// runs as built. A dagboard that passes the check never shows this: it runs the workspace's version.
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import type { LibraryVersionChoice } from '@microquant/contracts/sources';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import { shortCommit } from '../bundles/sources/sources.ts';

/** A version as the choice names it: its tag, or else its commit, short. */
export const choiceVersion = (commit: string, tag?: string): string =>
  tag ?? shortCommit(commit);

/** What the choice says of a library: the version the dagboard was built with, the workspace's, and why it doesn't run there. */
export function versionChoiceText(
  name: string,
  { repo, workspace, workspaceTag, dagboard, dagboardTag, outcome, bricks = [], message }: LibraryVersionChoice
): string {
  const values = {
    name,
    repo,
    built: choiceVersion(dagboard, dagboardTag),
    version: choiceVersion(workspace, workspaceTag),
    bricks: formatList(bricks),
    count: bricks.length,
  };
  switch (outcome) {
    case 'api':
      return t(
        '{name} was built with {repo} {built}. The workspace runs {version}, which removes {bricks} or changes {count, plural, one {its} other {their}} inputs or outputs.',
        values
      );
    case 'differs':
      return t(
        '{name} was built with {repo} {built}. The workspace runs {version}, where {bricks} {count, plural, one {gives} other {give}} other results.',
        values
      );
    case 'failed':
      return t(
        "{name} was built with {repo} {built}. The workspace runs {version}, where it doesn't compute: {message}",
        { ...values, message: message ?? '' }
      );
  }
}

/**
 * The libraries of a dagboard brought into the workspace whose check failed, with the choice:
 * update the workspace to the dagboard's versions, or leave it in its source.
 */
export function VersionChoices({
  name,
  source,
  choices,
  busy,
  onUpdate,
  onLeave,
}: {
  /** The dagboard's id. */
  name: string;
  /** The title of the source it's in. */
  source: string;
  choices: LibraryVersionChoice[];
  /** While the choice made runs, both wait. */
  busy: boolean;
  onUpdate: () => void;
  onLeave: () => void;
}) {
  const one = choices.length === 1 ? choices[0] : undefined;
  return (
    <Stack gap="sm" data-testid="version-choices">
      <Alert
        color="yellow"
        title={t('Built with another version')}
        data-testid="version-choice-alert"
      >
        <Stack gap={6}>
          {choices.map((choice) => (
            <Text
              key={choice.repo}
              size="sm"
              data-testid="version-choice"
              data-repo={choice.repo}
              data-outcome={choice.outcome}
            >
              {versionChoiceText(name, choice)}
            </Text>
          ))}
        </Stack>
      </Alert>
      <Text size="sm">
        {t(
          'The workspace runs one version of each library. Update it to the version {name} was built with, which first checks your other dagboards that use it, or leave {name} in {source}, where it runs as built.',
          { name, source }
        )}
      </Text>
      <Group justify="flex-end">
        <Button
          variant="default"
          onClick={onLeave}
          disabled={busy}
          data-testid="version-choice-leave"
        >
          {t('Leave it in {source}', { source })}
        </Button>
        <Button
          loading={busy}
          onClick={onUpdate}
          data-testid="version-choice-update"
        >
          {one === undefined
            ? t('Update the workspace to its versions')
            : t('Update the workspace to {version}', {
                version: choiceVersion(one.dagboard, one.dagboardTag),
              })}
        </Button>
      </Group>
    </Stack>
  );
}
