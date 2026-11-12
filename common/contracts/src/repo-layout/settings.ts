// A format-4 workspace's settings.json: its reader, its JSON Schema, and the names of its
// libraries, with their defaults. The settings that belong to one browser, such as the theme, the
// language, the home page, the sidebar and the tips, aren't in it.

import schemaJson from '../../schemas/settings.schema.json' with { type: 'json' };
import type { JsonSchema } from '../json-schema.ts';
import { readFormatFile, SETTINGS_FILE } from './format.ts';

/** settings.json's JSON Schema (schemas/settings.schema.json). */
export const settingsSchema: JsonSchema = schemaJson;

/** The Python library's name when settings.json names none, as a new workspace's is. */
export const DEFAULT_PYTHON_LIBRARY = 'workspace';

/** A workspace's settings, as settings.json holds them. Every key but `format` is optional. */
export interface WorkspaceSettings {
  format: 4;
  /** The workspace's name, as people see it. */
  name?: string;
  /** What the workspace holds. */
  description?: string;
  /** A library repo's release version, such as `1.5.0`. A user's workspace has none. */
  version?: string;
  /** Its libraries' names, by language: see libraryNames for their defaults. */
  library?: { python?: string; r?: string };
  /** The app's look: an mq.settings.Appearance in protobuf's JSON form. */
  appearance?: Record<string, unknown>;
  /** The favourite dagboards, each `dagboard:<title>`. */
  favourites?: string[];
  /** The titles of the dagboards whose results are kept with them, in `dagboards/<title>.results.json`. */
  keepResults?: string[];
  /** The URL of the GitHub or GitLab repo the workspace is pushed to. */
  remote?: string;
}

/**
 * The settings settings.json holds, as its object: keys this reader doesn't know stay in it, so a
 * rewrite of the object keeps them. Throws NewerFormatError for a newer format, and a
 * RepoLayoutError for a file the schema refuses.
 */
export const readSettings = (content: string | Uint8Array): WorkspaceSettings =>
  readFormatFile(SETTINGS_FILE, content, settingsSchema) as unknown as WorkspaceSettings;

/** An R package's name that a library may have: letters and digits, as R's and Python's names share them. */
const R_LIBRARY_NAME = /^[A-Za-z][A-Za-z0-9]*$/u;

/**
 * The workspace's libraries' names, by language, which its dagboards name their bricks by.
 * The Python library is `library.python`, or `workspace`. The R library is `library.r`, or else
 * the Python library's name when that's letters and digits alone, since an R package's name can't
 * hold `_`; otherwise it has none, and a workspace with R bricks must name it.
 */
export function libraryNames(settings?: Pick<WorkspaceSettings, 'library'>): { python: string; r?: string } {
  const python = settings?.library?.python ?? DEFAULT_PYTHON_LIBRARY;
  const r = settings?.library?.r ?? (R_LIBRARY_NAME.test(python) ? python : undefined);
  return { python, ...(r !== undefined && { r }) };
}
