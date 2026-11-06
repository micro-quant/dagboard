// Where a format 1 bundle keeps each of its parts: a folder for each kind, whose files are named
// from the ids they hold (fileName), the two settings' files, and the data files, whose paths
// must stay inside data/ so that extracting the zip writes inside its folder.

import { AppearanceSchema, UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { fileName, invalid } from '../files.ts';

/** The settings' object types. */
export const USER_SETTINGS = UserSettingsSchema.typeName;
export const APPEARANCE = AppearanceSchema.typeName;

export const DAGBOARDS = 'dagboards/';
export const FUNCTIONS = 'functions/';
export const SNAPSHOTS = 'snapshots/';
export const SETTINGS = 'settings/';
export const DATA = 'data/';

/** Where a bundle keeps each of its parts, from its id or its data file's path. */
export const dagboardPath = (id: string): string => `${DAGBOARDS}${fileName(id)}.json`;
export const snapshotPath = (id: string): string => `${SNAPSHOTS}${fileName(id)}.json`;
export const functionPath = (id: string): string => `${FUNCTIONS}${fileName(id)}.json`;
export const USER_SETTINGS_PATH = `${SETTINGS}user.json`;
export const APPEARANCE_PATH = `${SETTINGS}appearance.json`;
export const dataPath = (path: string): string => `${DATA}${path}`;

/**
 * Checks a data file's path in `data/`: a relative path whose every part is a name, with no empty
 * part, `.`, `..` or backslash. Throws INVALID_ARGUMENT for one that isn't.
 */
export function checkDataPath(path: string): void {
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..') || path.includes('\\')) {
    throw invalid(`${JSON.stringify(`${DATA}${path}`)} isn't a path inside ${DATA}`);
  }
}
