// A file that carries this browser's variables and secrets to another browser, or keeps a backup of
// them, and its import, which says what each item would change before anything is saved.
//
// - **The file.** The variables go as they are, since their tab shows them. The secrets go as
//   they're stored, each value encrypted, with the vault's key wrapped by its passphrase alone
//   (vault.ts), so a secret's value never leaves the browser unencrypted, and only the passphrase
//   opens it.
// - **The import.** Each variable and secret of the file is New, the Same as this browser's, or
//   Different: another value, or for a secret other allowed hosts. New ones are added, the same
//   ones left, and a different one replaces this browser's only where the user says so. A secret
//   keeps this browser's placeholder, where it has one of that name, so the bricks that read it go
//   on working.
// - A file of secrets alone, which the Secrets tab exported before, is read too.
import { isExportedSecrets, SECRETS_FORMAT, type ExportedSecrets, type OpenedSecret } from './vault.ts';
import type { Variable } from './variables.ts';

/** The format of an export of the variables and the secrets. */
export const ENVIRONMENT_FORMAT = 'dagboard-environment';

/** The export's file name. */
export const ENVIRONMENT_FILE = 'dagboard-environment.json';

/** What an export holds: the variables, and the secrets where there are any. */
export interface EnvironmentFile {
  variables: Variable[];
  secrets?: ExportedSecrets;
}

/** The export's text. */
export function writeEnvironmentFile({ variables, secrets }: EnvironmentFile): string {
  return JSON.stringify({ format: ENVIRONMENT_FORMAT, version: 1, variables, ...(secrets !== undefined && secrets.secrets.length > 0 && { secrets }) }, null, 2);
}

/** Why a file can't be imported. */
export class NotAnExport extends Error {
  constructor() {
    super("This file isn't an export of variables and secrets.");
    this.name = 'NotAnExport';
  }
}

/** What an export's text holds, or NotAnExport where it isn't one. */
export function readEnvironmentFile(text: string): EnvironmentFile {
  let file: { format?: unknown; variables?: unknown; secrets?: unknown };
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new NotAnExport();
  }
  if (typeof file !== 'object' || file === null) throw new NotAnExport();
  if (file.format === SECRETS_FORMAT && isExportedSecrets(file)) {
    return { variables: [], secrets: file };
  }
  if (file.format !== ENVIRONMENT_FORMAT || !Array.isArray(file.variables)) throw new NotAnExport();
  const variables = file.variables.map((variable: unknown) => {
    const { name, value } = (variable ?? {}) as { name?: unknown; value?: unknown };
    if (typeof name !== 'string' || typeof value !== 'string' || name === '') throw new NotAnExport();
    return { name, value };
  });
  if (file.secrets !== undefined && !isExportedSecrets(file.secrets)) throw new NotAnExport();
  return { variables, ...(file.secrets !== undefined && { secrets: file.secrets as ExportedSecrets }) };
}

/** What an item of the file would change: nothing here of its name, the same, or something else. */
export type ImportStatus = 'new' | 'same' | 'different';

/** A variable or a secret of the file, beside this browser's of its name, if any. */
export type ImportItem =
  | { kind: 'variable'; name: string; status: ImportStatus; value: string; current?: string }
  | { kind: 'secret'; name: string; status: ImportStatus; value: string; hosts: string[]; currentHosts?: string[] };

/** An item's key among the import's items. */
export const itemKey = ({ kind, name }: Pick<ImportItem, 'kind' | 'name'>): string => `${kind}:${name}`;

const sameHosts = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().every((host, i) => host === [...b].sort()[i]);

/**
 * The file's variables and secrets, each beside this browser's: `variables`, and `secrets` with
 * their values decrypted. The variables come first, each kind by name.
 */
export function planImport(
  file: { variables: readonly Variable[]; secrets: readonly OpenedSecret[] },
  here: { variables: readonly Variable[]; secrets: readonly OpenedSecret[] },
): ImportItem[] {
  const byName = <T extends { name: string }>(items: readonly T[]) => new Map(items.map((item) => [item.name, item]));
  const variables = byName(here.variables);
  const secrets = byName(here.secrets);
  const sorted = <T extends { name: string }>(items: readonly T[]) => [...byName(items).values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return [
    ...sorted(file.variables).map(({ name, value }): ImportItem => {
      const current = variables.get(name)?.value;
      return { kind: 'variable', name, value, status: current === undefined ? 'new' : current === value ? 'same' : 'different', ...(current !== undefined && { current }) };
    }),
    ...sorted(file.secrets).map(({ name, value, hosts }): ImportItem => {
      const current = secrets.get(name);
      const status = current === undefined ? 'new' : current.value === value && sameHosts(current.hosts, hosts) ? 'same' : 'different';
      return { kind: 'secret', name, value, hosts, status, ...(current !== undefined && { currentHosts: current.hosts }) };
    }),
  ];
}

/** The items an import saves: the new ones, and the different ones whose keys `replace` holds. */
export const itemsToSave = (items: readonly ImportItem[], replace: ReadonlySet<string>): ImportItem[] =>
  items.filter((item) => item.status === 'new' || (item.status === 'different' && replace.has(itemKey(item))));
