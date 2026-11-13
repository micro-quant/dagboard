// The name of the workspace's library, asked for in place before the workspace is kept in a repo
// or a cloud drive's folder, which others reach, while the library still has the name every
// workspace's has until it's named, `workspace`, and the workspace has bricks of its own. It starts
// from a name made from the place's, as a new workspace's library is named, such as ada_dagboards
// for the repo ada/dagboards, until the user types their own.
import { useState } from 'react';
import { TextInput } from '@mantine/core';
import { libraryNameFor } from '@microquant/contracts/repo-layout';
import { t } from '@microquant/model/core/i18n/locale';

import { newLibraryNameError } from '../user-settings/sections/library-name.ts';
import { useAppLibraries } from '../user-settings/sections/useAppLibraries.ts';
import { useStorageStatus } from './workspace-storage.ts';

/** The library's name a chooser asks for, where it asks for one. */
export interface AskedLibrary {
  /** Whether the chooser asks for the name: the status says the library is unnamed, and the place is one others reach. */
  asked: boolean;
  /** The name in the field: the user's, or the one from the place's name. */
  name: string;
  onName: (name: string) => void;
  /** Why the name can't be the library's. */
  error?: string;
  /** The name to keep the workspace with, where the chooser asks for one and it's valid. */
  library?: string;
}

/**
 * The name the chooser asks for before the workspace is kept in `place`, a repo's path or a
 * folder's name, where `shared`, as a repo and a cloud drive's folder are, but the subscriber's
 * account isn't.
 */
export function useAskedLibrary(place: string, shared = true): AskedLibrary {
  const { data: status } = useStorageStatus();
  const libraries = useAppLibraries();
  const [typed, setTyped] = useState<string>();
  const asked = shared && status?.unnamedLibrary === true;
  const name = typed ?? libraryNameFor(place, libraries);
  const error = asked
    ? newLibraryNameError(name.trim(), libraries)
    : undefined;
  return {
    asked,
    name,
    onName: setTyped,
    ...(error !== undefined && { error }),
    ...(asked && error === undefined && { library: name.trim() }),
  };
}

/** The field of the name a chooser asks for, where it asks for one. */
export function LibraryNameField({
  library: { asked, name, onName, error },
  disabled,
}: {
  library: AskedLibrary;
  disabled?: boolean;
}) {
  if (!asked) return null;
  return (
    <TextInput
      size="xs"
      label={t('Library name')}
      description={t(
        "Others will reach the workspace there, so name its library first: its bricks' files go in a folder of this name, as in {name}/double.py.",
        { name: error === undefined && name.trim() !== '' ? name.trim() : 'my_library' }
      )}
      inputWrapperOrder={['label', 'description', 'input', 'error']}
      value={name}
      required
      error={error}
      disabled={disabled}
      spellCheck={false}
      autoComplete="off"
      data-testid="storage-library-name"
      onChange={(event) => onName(event.currentTarget.value)}
    />
  );
}
