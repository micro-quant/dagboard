import {
  isPackageName,
  UNNAMED_LIBRARY,
} from '@microquant/contracts/repo-layout';
import { t } from '@microquant/model/core/i18n/locale';

/** Why `name` can't name the workspace's library, as the monoserver checks it, or undefined. */
export function libraryNameError(
  name: string,
  libraries: Set<string>
): string | undefined {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return t(
      'A library name starts with a letter or _, and has only letters, digits and _, with no spaces or accents.'
    );
  }
  if (libraries.has(name)) {
    return t("{name} is one of the app's libraries: pick another name.", {
      name,
    });
  }
  return undefined;
}

/**
 * Why `name` can't be the name the user gives the workspace's library before others reach it, or
 * undefined: one libraryNameError refuses, or one that isn't a Python package's in lower case,
 * a keyword of Python's, which an import can't name, or `workspace`, which every library has until
 * it's named.
 */
export function newLibraryNameError(
  name: string,
  libraries: Set<string>
): string | undefined {
  const refused = libraryNameError(name, libraries);
  if (refused) return refused;
  if (name === UNNAMED_LIBRARY) {
    return t(
      "Every workspace's library is called workspace until it's named: pick another name."
    );
  }
  if (name !== name.toLowerCase()) {
    return t('Use lower case: a library name has lower-case letters, digits and _.');
  }
  if (!isPackageName(name)) {
    return t("{name} is one of Python's keywords: pick another name.", { name });
  }
  return undefined;
}
