// The Link tab's view for a git repo's working tree, with a remote on GitHub or GitLab: the link
// pins the commit that holds the dagboard as saved, so everyone opens the same version, or names
// the branch, for the latest there. Changes not committed or not pushed are named, with the
// commands that commit and push them, or the last pushed version's link.
import { useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  Button,
  Code,
  Group,
  List,
  Radio,
  Stack,
  Text,
} from '@mantine/core';
import { withoutCredentials } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';
import CustomRadioGroup from '@microquant/ui-kit/core/custom/CustomRadioGroup.tsx';

import { PlaceRow } from '../../../core/bundles/ShareParts.tsx';
import {
  isPushed,
  pushCommands,
  remoteRepo,
  shortCommit,
  type GitShare,
} from '../share.ts';
import { PinnedLink } from './LinkParts.tsx';
import { useShareViaGit } from './useShareViaGit.ts';
import { CopyText } from '../../../core/common/CopyText.tsx';
import { useShellSlotsIfAny } from '../../../core/layouts/main-layout/ShellSlots.tsx';

// How many of the changes the dialog names, before "and N more"
const NAMED_CHANGES = 5;

/** What the link opens while the remote doesn't have the dagboard as saved */
type VersionChoice = 'push' | 'pushed';

/**
 * In a git repo's working tree: the link pinned to the commit, once the remote has the dagboard
 * as saved, and until then what's missing, with the commands, or the last pushed version's link.
 * `again` checks again.
 */
export function GitLink({
  share,
  dagboard,
  again,
  onClose,
}: {
  share: GitShare;
  dagboard: string;
  again: ReactNode;
  onClose: () => void;
}) {
  const repo = remoteRepo(share);
  const shareViaGit = useShareViaGit(onClose);
  const [choice, setChoice] = useState<VersionChoice>('push');

  if (share.remote === undefined) {
    return (
      <Stack align="flex-start">
        <Text size="sm">
          {t(
            'The folder {folder} is a git repo with no remote. Add one on GitHub or GitLab and push to get a link.',
            { folder: share.folder }
          )}
        </Text>
        <Group gap="xs">
          <Button size="xs" variant="default" onClick={shareViaGit}>
            {t('Share via git…')}
          </Button>
          {again}
        </Group>
      </Stack>
    );
  }
  if (repo === undefined) {
    return (
      <Stack align="flex-start">
        <Text size="sm">
          {t(
            'The folder {folder} pushes to {remote}. Links open only repos on GitHub or GitLab.',
            {
              folder: share.folder,
              remote: withoutCredentials(share.remote),
            }
          )}
        </Text>
        {again}
      </Stack>
    );
  }
  if (share.branch === undefined) {
    return (
      <Stack align="flex-start">
        <Text size="sm">
          {t(
            "The repo in the folder {folder} isn't on a branch. Check out a branch and push it.",
            { folder: share.folder }
          )}
        </Text>
        {again}
      </Stack>
    );
  }
  const place = (
    <PlaceRow
      icon="tabler:brand-git"
      place={`${repo.host}/${repo.path}`}
      line={t('Its link opens it for anyone who can read the repo.')}
    />
  );
  if (isPushed(share)) {
    return (
      <Stack gap="md">
        {place}
        <PinnedLink
          repo={repo}
          dagboard={dagboard}
          branch={share.branch}
          commit={share.head!}
        />
      </Stack>
    );
  }

  const last = share.inPushed ? share.pushed : undefined;
  return (
    <Stack gap="md">
      {place}
      <NotPushedAlert
        share={share}
        repo={repo.path}
        branch={share.branch}
        dagboard={dagboard}
      />
      <VersionChoices choice={choice} last={last} onChange={setChoice} />
      {choice === 'pushed' && last ? (
        <PinnedLink
          repo={repo}
          dagboard={dagboard}
          branch={share.branch}
          commit={last}
        />
      ) : (
        <PushCommands share={share} dagboard={dagboard} again={again} />
      )}
    </Stack>
  );
}

/**
 * What the remote `repo` lacks of the dagboard as saved: the changes not committed, the first
 * of them by name, and whether `branch` has commits not pushed.
 */
function NotPushedAlert({
  share,
  repo,
  branch,
  dagboard,
}: {
  share: GitShare;
  repo: string;
  branch: string;
  dagboard: string;
}) {
  const unpushed = share.head !== undefined && !share.headPushed;
  return (
    <Alert
      color="yellow"
      title={t("{repo} doesn't have {name} as saved yet", {
        repo,
        name: dagboard,
      })}
      data-testid="share-not-pushed"
    >
      <Stack gap={4}>
        {share.uncommitted.length > 0 && (
          <>
            <Text size="sm">{t('Not committed:')}</Text>
            <List size="sm" data-testid="share-uncommitted">
              {share.uncommitted.slice(0, NAMED_CHANGES).map((path) => (
                <List.Item key={path}>
                  <Code>{path}</Code>
                </List.Item>
              ))}
            </List>
            {share.uncommitted.length > NAMED_CHANGES && (
              <Text size="sm">
                {t('and {count} more', {
                  count: share.uncommitted.length - NAMED_CHANGES,
                })}
              </Text>
            )}
          </>
        )}
        {unpushed && (
          <Text size="sm" data-testid="share-unpushed">
            {share.pushed === undefined
              ? t("The branch {branch} isn't pushed yet.", { branch })
              : t("Commits on {branch} aren't pushed yet.", { branch })}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}

/**
 * Commit and push first, or, where the remote has a version of the dagboard, the commit `last`,
 * share that.
 */
function VersionChoices({
  choice,
  last,
  onChange,
}: {
  choice: VersionChoice;
  last?: string;
  onChange: (choice: VersionChoice) => void;
}) {
  return (
    <CustomRadioGroup
      value={choice}
      onChange={(value) => onChange(value === 'pushed' ? 'pushed' : 'push')}
      aria-label={t('Version to share')}
    >
      <Stack gap="xs">
        <Radio value="push" label={t('Commit and push first')} />
        {last && (
          <Radio
            value="pushed"
            label={t('Share the last pushed version')}
            description={t('Commit {commit}, without the changes above', {
              commit: shortCommit(last),
            })}
          />
        )}
      </Stack>
    </CustomRadioGroup>
  );
}

/** The commands that commit and push the dagboard, to run in the folder, with their Copy button. */
function PushCommands({
  share,
  dagboard,
  again,
}: {
  share: GitShare;
  dagboard: string;
  again: ReactNode;
}) {
  const commands = useRef<HTMLPreElement>(null);
  const { track } = useShellSlotsIfAny();
  return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm">
        {t('In a terminal, in the folder {folder}:', {
          folder: share.folder,
        })}
      </Text>
      <Code block ref={commands} data-testid="share-commands" w="100%">
        {pushCommands(share, dagboard)}
      </Code>
      <CopyText value={pushCommands(share, dagboard)} select={commands}>
        {({ copied, copy, feedback }) => (
          <>
            <Group gap="xs">
              <Button
                size="xs"
                variant="default"
                fw={400}
                onClick={() => {
                  copy();
                  track?.('Dagboard shared', { method: 'git' });
                }}
              >
                {copied ? t('Copied') : t('Copy the commands')}
              </Button>
              {again}
            </Group>
            {feedback}
          </>
        )}
      </CopyText>
    </Stack>
  );
}
