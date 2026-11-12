import { useState, type ReactNode } from 'react';
import { Stack, Text, TextInput } from '@mantine/core';
import { withoutCredentials } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { useUserSettingsMutations } from '../../user-settings/hooks/useUserSettingsSaver.ts';
import { isSubmitEnter } from '../../utils/keyboard.ts';
import { remoteError, repoOf } from '../share-repo.ts';

// A URL, the same in every language
const EXAMPLE_REMOTE = 'https://github.com/you/dagboards';

/**
 * The repo's URL, which saves as the user leaves the field or presses Enter. One that isn't a
 * repo's on GitHub or GitLab says why under the field and saves nothing, and an empty one saves
 * none.
 */
export function RemoteField({ remote, label = t('Repo URL') }: { remote: string; label?: ReactNode }) {
  const { setGitRemote } = useUserSettingsMutations();
  const [url, setUrl] = useState(remote);
  // The URL last saved, so that leaving the field after Enter doesn't save it again
  const [saved, setSaved] = useState(remote);
  const [error, setError] = useState<string>();
  const repo = repoOf(saved);

  const save = () => {
    // A URL with a token in it saves without, since the settings are the workspace's files
    const given = withoutCredentials(url);
    const refused = given === '' ? undefined : remoteError(given);
    setError(refused);
    if (refused) return;
    setUrl(given);
    if (given !== saved) {
      setSaved(given);
      setGitRemote(given || undefined);
    }
  };

  return (
    <Stack gap={4}>
      <TextInput
        label={label}
        description={t(
          'Create an empty repo with no README at {github} or {gitlab}, then paste its URL.',
          { github: 'github.com/new', gitlab: 'gitlab.com/projects/new' }
        )}
        placeholder={EXAMPLE_REMOTE}
        value={url}
        error={error}
        spellCheck={false}
        autoComplete="off"
        data-testid="git-remote"
        onChange={(event) => {
          setUrl(event.currentTarget.value);
          setError(undefined);
        }}
        onBlur={save}
        onKeyDown={(event) => {
          if (!isSubmitEnter(event)) return;
          event.preventDefault();
          save();
        }}
      />
      <Text size="xs" c="dimmed" data-testid="readme-links">
        {repo
          ? t(
              'The README links to {repo}, to open its dagboards in the app from its default branch.',
              { repo: `${repo.host}/${repo.path}` }
            )
          : t('The README links to the repo, to open its dagboards in the app.')}
      </Text>
    </Stack>
  );
}
