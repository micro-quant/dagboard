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
