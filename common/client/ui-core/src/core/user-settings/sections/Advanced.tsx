import { useState } from 'react';
import {
  Box,
  Collapse,
  Group,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { WORKSPACE_LIBRARY } from '../../types/UserSettings.ts';
import { isSubmitEnter } from '../../utils/keyboard.ts';
import { useUserSettings } from '../hooks/useUserSettings.ts';
import { useUserSettingsMutations } from '../hooks/useUserSettingsSaver.ts';
import { libraryNameError } from './library-name.ts';
import { useAppLibraries } from './useAppLibraries.ts';

/**
 * Advanced, closed until the user opens it: the workspace's library name, as the user's settings
 * have it, which the field starts from.
 */
export function Advanced() {
  const [opened, setOpened] = useState(false);
  const { data: library = WORKSPACE_LIBRARY } = useUserSettings(
    (s) => s.workspaceLibrary ?? WORKSPACE_LIBRARY
  );
  return (
    <Box>
      <UnstyledButton
        aria-expanded={opened}
        onClick={() => setOpened((was) => !was)}
        data-testid="storage-advanced"
      >
        <Group gap={4}>
          <CustomIconWrapper
            icon={opened ? 'tabler:chevron-down' : 'tabler:chevron-right'}
            size="sm"
          />
          <Text size="sm" fw={500}>
            {t('Advanced')}
          </Text>
        </Group>
      </UnstyledButton>
      <Collapse expanded={opened}>
        <Box mt="sm">
          {/* Starts again from the name saved, once it changes */}
          <LibraryNameInput key={library} library={library} />
        </Box>
      </Collapse>
    </Box>
  );
}

/**
 * The field, which saves the name as the user leaves it or presses Enter. A name that isn't a
 * Python identifier, or that names one of the app's libraries, says why under the field and saves
 * nothing. An empty name, or the default's, saves none, so the default applies.
 */
function LibraryNameInput({ library }: { library: string }) {
  const libraries = useAppLibraries();
  const { setWorkspaceLibrary } = useUserSettingsMutations();
  const [name, setName] = useState(library);
  // The name last saved, so that leaving the field after Enter doesn't save it again
  const [saved, setSaved] = useState(library);
  const [error, setError] = useState<string>();

  const save = () => {
    const picked = name.trim() || WORKSPACE_LIBRARY;
    const refused =
      picked === WORKSPACE_LIBRARY
        ? undefined
        : libraryNameError(picked, libraries);
    setError(refused);
    if (refused) return;
    setName(picked);
    if (picked !== saved) {
      setSaved(picked);
      setWorkspaceLibrary(picked === WORKSPACE_LIBRARY ? undefined : picked);
    }
  };

  return (
    <TextInput
      label={t('Library name')}
      description={t(
        "The folder of the Logic Bricks in the workspace's files, such as workspace/double.py."
      )}
      inputWrapperOrder={['label', 'description', 'input', 'error']}
      styles={{ wrapper: { maxWidth: 320 } }}
      value={name}
      error={error}
      spellCheck={false}
      autoComplete="off"
      data-testid="workspace-library"
      onChange={(event) => {
        setName(event.currentTarget.value);
        setError(undefined);
      }}
      onBlur={save}
      onKeyDown={(event) => {
        if (!isSubmitEnter(event)) return;
        // Not the form's submit
        event.preventDefault();
        save();
      }}
    />
  );
}
