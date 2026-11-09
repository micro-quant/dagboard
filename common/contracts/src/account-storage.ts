// Subscribers' server storage: the account service's storage routes at api.dagboard.ai,
// which keep a subscriber's workspace on dagboard.ai's servers, beside the browser's own copy, and
// which the single-user app syncs as it syncs a folder in a cloud drive. Each
// subscriber has a tree of folders and files, whose top folder is `root`, and reaches only their
// own: every route takes their Firebase ID token. Their plan's allowance limits what they keep: its
// bytes, and the dagboards of a plan that counts them, as Stripe's Products set them, where
// the Free plan keeps none. Over it, or on a plan with none, writes are refused, while reads,
// deletes and the export still work. Both ends read these contracts: the account service, and the app.

import { DAGBOARDS_FOLDER } from './repo-layout.ts';

/** The storage routes, each with the subscriber's Firebase ID token. */
export const STORAGE_ROUTES = {
  /** GET → StorageUsage. */
  usage: '/v1/storage/usage',
  /** GET `?id=` → StorageItem. DELETE `?id=` → 204: removes the item, and what a folder holds, at once, with no bin. */
  item: '/v1/storage/item',
  /** GET `?id=` → StorageChildren: what the folder holds. */
  children: '/v1/storage/children',
  /** GET `?id=` → the file's bytes. PUT the bytes, `?id=` over a file, or `?folder=&name=` for the file of that name → StorageItem. */
  content: '/v1/storage/content',
  /** POST NewFolder → StorageItem: the folder made, or the one of that name there. */
  folder: '/v1/storage/folder',
} as const;

/** GET → one zip of everything the account service keeps for the subscriber: `account.json`, the export, and their files under `workspace/`. */
export const ACCOUNT_ARCHIVE = '/v1/account/archive';

/** The id of the subscriber's top folder, which their workspaces' folders go in, as a drive's app folder. */
export const STORAGE_ROOT = 'root';

/** The end of a dagboard's file's name, which the dagboards a plan allows count. */
export const DAGBOARD_FILE = '.dgb';

/**
 * Whether the file at `path`, its folders' names and its own from the top folder's, is one of the
 * dagboards a plan allows: a workspace folder's `dagboards/<title>.dgb`. A sync's conflict copy,
 * `<workspace>/conflicts/<time>/dagboards/<title>.dgb`, and any other `.dgb` file aren't.
 */
export const isWorkspaceDagboard = (path: readonly string[]): boolean =>
  path.length === 3 && path[1] === DAGBOARDS_FOLDER && path[2]!.endsWith(DAGBOARD_FILE);

/** The longest name of a file or folder, in UTF-8 bytes. */
export const STORAGE_NAME_BYTES = 255;

/** A file or folder. Two items in a folder never share a name, which compares as it is, case included. */
export interface StorageItem {
  /** Its id, which doesn't change while it's there. */
  id: string;
  name: string;
  kind: 'file' | 'folder';
  /** The folder it's in, and null for the top folder. */
  parent: string | null;
  /** A file's size in bytes, and 0 for a folder. */
  size: number;
  /** When it last changed: a file's bytes, or a folder's when an item was last written in it or in a folder under it. RFC 3339. */
  modified: string;
}

export interface StorageChildren {
  items: StorageItem[];
}

/** A folder named `name` in the folder `folder`. */
export interface NewFolder {
  folder: string;
  name: string;
}

/** What the subscriber keeps, against what their plan allows. */
export interface StorageUsage {
  /** The plan that applies: theirs while it's active, and the fallback plan otherwise. */
  plan: string;
  usedBytes: number;
  /** What the plan allows, in bytes: 0 for a plan with no server storage, and null for no limit. */
  allowedBytes: number | null;
  /** The files and folders kept. */
  items: number;
  maxItems: number;
  /** The dagboards kept, each a workspace folder's `dagboards/<title>.dgb` (isWorkspaceDagboard). */
  dagboards: number;
  /** The most the plan allows, or null for no limit. */
  maxDagboards: number | null;
  /** The largest file a write takes. */
  maxFileBytes: number;
}

/** The codes of the refusals that aren't the usual ones of their status. */
export const STORAGE_ERRORS = {
  /** 507: the write would go over the plan's allowance. */
  quotaExceeded: 'STORAGE_QUOTA_EXCEEDED',
  /** 507: the subscriber keeps the most items there may be. */
  tooManyItems: 'STORAGE_TOO_MANY_ITEMS',
  /** 507: the subscriber keeps the most dagboards their plan allows. */
  tooManyDagboards: 'STORAGE_TOO_MANY_DAGBOARDS',
  /** 403: the plan that applies has no server storage. */
  notIncluded: 'STORAGE_NOT_INCLUDED',
  /** 413: the file is larger than a write takes. */
  fileTooLarge: 'STORAGE_FILE_TOO_LARGE',
} as const;

export type StorageErrorCode = (typeof STORAGE_ERRORS)[keyof typeof STORAGE_ERRORS];

/** A refusal: a message for the subscriber, and a code where STORAGE_ERRORS has one. */
export interface StorageRefusal {
  error: string;
  code?: StorageErrorCode;
}

/** What's wrong with `name` as a file's or folder's, or undefined when it's a good one. */
export function storageNameProblem(name: unknown): string | undefined {
  if (typeof name !== 'string' || name === '' || name === '.' || name === '..') {
    return 'A name is some text, other than . and ..';
  }
  // eslint-disable-next-line no-control-regex -- control characters are what it refuses
  if (/[/\\\u0000-\u001f\u007f]/.test(name)) {
    return 'A name has no slash, backslash or control character';
  }
  if (new TextEncoder().encode(name).length > STORAGE_NAME_BYTES) {
    return `A name is at most ${STORAGE_NAME_BYTES} bytes`;
  }
  return undefined;
}
