// A git library's brick pinned to a commit, `<repo>@<commit>/<module.path>`, whose code
// never changes in place: its code opens read-only, under this banner, which names the repo,
// the commit, and the tag it was pinned at, and copies its code for the user to paste by hand. In a
// dagboard's edit mode, "Edit this brick…" makes a commit of the user's own instead, on the
// same local branch when the commit is already theirs.
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { gitReference } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';
import { useQuery } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { CopyText } from '../common/CopyText.tsx';

export function PinnedBrickBanner({
  brick,
  code,
  onEdit,
}: {
  /** The brick, `<repo>@<commit>/<module.path>`. */
  brick: string;
  code: string;
  /** Opens Edit this brick, which only a dagboard's edit mode offers. */
  onEdit?: () => void;
}) {
  const { workspaceSources } = useBackend();
  const git = gitReference(brick)!;
  const { data: pin } = useQuery({
    queryKey: ['pinnedCommit', git.repo.toLowerCase(), git.commit],
    queryFn: () =>
      workspaceSources!.pinnedCommit({ repo: git.repo, commit: git.commit }),
    enabled: workspaceSources !== undefined,
  });

  return (
    <Alert
      color="gray"
      radius={0}
      title={t('{brick} is pinned to a commit', { brick: git.path })}
      data-testid="pinned-brick-banner"
      className="display-none-during-browser-print"
    >
      <Stack gap="xs">
        <Text size="sm">
          {t(
            "It's {repo}'s Logic Brick at commit {commit}{tag, select, none {} other {, tagged {tag}}}{own, select, yes {, a commit of your own} other {}}. Its code never changes, so it opens read-only.",
            {
              repo: git.repo,
              commit: git.commit.slice(0, 7),
              tag: pin?.tag || 'none',
              own: pin?.local ? 'yes' : 'no',
            }
          )}{' '}
          {onEdit
            ? t('Edit it to make your own commit, or copy its code to use elsewhere.')
            : t(
                "To change it, choose Edit this brick… on its node in a dagboard's edit mode, or copy its code to use elsewhere."
              )}
        </Text>
        <CopyText value={code}>
          {({ copied, copy, feedback }) => (
            <>
              <Group gap="sm">
                <Button
                  size="xs"
                  variant="default"
                  onClick={copy}
                  data-testid="copy-brick-code"
                >
                  {copied ? t('Copied') : t('Copy code')}
                </Button>
                {onEdit && (
                  <Button
                    size="xs"
                    variant="default"
                    onClick={onEdit}
                    data-testid="pinned-brick-edit"
                  >
                    {t('Edit this brick…')}
                  </Button>
                )}
              </Group>
              {feedback}
            </>
          )}
        </CopyText>
      </Stack>
    </Alert>
  );
}
