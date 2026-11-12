// A repo's files converted from workspace format 3 to format 4, as the app will write them, so a
// test reads the same workspace in both formats: settings.json in place of pyproject.toml and
// `.dagboard/settings/`, pyenv.json with what pyproject.toml declares, the package moved from
// `<library>/` to `logicbricks/python/<library>/`, and the lock's format 4.

import { pyprojectEnvironment, readPyproject } from '@microquant/contracts/repo-layout';

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const encode = (value: unknown): Uint8Array => new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);

const USER = '.dagboard/settings/user.json';
const APPEARANCE = '.dagboard/settings/appearance.json';
const LOCK = '.dagboard/lock.json';

/**
 * `files`, a format-3 repo's, in format 4. A favourite stays as format 3 names it, `dagboard:<title>`,
 * and the user's settings' styles that format 4 keeps, the dagboards whose results are kept with
 * them and the repo it's pushed to, go to settings.json's keepResults and remote.
 */
export function format4Of(files: ReadonlyMap<string, Uint8Array>, { pyenv = true }: { pyenv?: boolean } = {}): Map<string, Uint8Array> {
  const pyproject = decode(files.get('pyproject.toml')!);
  const library = readPyproject(pyproject).name;
  const out = new Map<string, Uint8Array>();
  const settings: Record<string, unknown> = { format: 4, library: { python: library } };
  for (const [path, bytes] of files) {
    if (path === 'pyproject.toml') continue;
    if (path === USER) {
      const { userSettings } = JSON.parse(decode(bytes)) as { userSettings: { favourites?: string[]; siteAppearance?: { styles?: Record<string, unknown> } } };
      const styles = userSettings.siteAppearance?.styles ?? {};
      if (userSettings.favourites !== undefined) settings.favourites = userSettings.favourites;
      if (Array.isArray(styles.committedResults)) settings.keepResults = styles.committedResults;
      if (typeof styles.gitRemote === 'string') settings.remote = styles.gitRemote;
    } else if (path === APPEARANCE) {
      settings.appearance = (JSON.parse(decode(bytes)) as { appearance: unknown }).appearance;
    } else if (path === LOCK) {
      out.set(path, encode({ ...(JSON.parse(decode(bytes)) as object), format: 4 }));
    } else if (path.startsWith(`${library}/`)) {
      out.set(`logicbricks/python/${path}`, bytes);
    } else {
      out.set(path, bytes);
    }
  }
  out.set('settings.json', encode(settings));
  const declared = pyprojectEnvironment(pyproject).pyenv;
  if (pyenv && Object.keys(declared).length > 1) {
    out.set('pyenv.json', encode(declared));
  }
  return out;
}
