// The Storage service's naming of the workspace's library, as the workspace is kept in a place: a
// new workspace's library is named from the place's name, so that two people's workspaces, which
// each may add as a source of the other's, don't both name it `workspace`. A workspace with bricks
// of its own whose library still has that name keeps it, unless the place is one others reach, a
// repo or a cloud drive's folder: then the user names it first.

import type { JsonObject } from '@bufbuild/protobuf';
import { isPackageName, libraryNameFor } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { USER_SETTINGS } from '../../bundles/format.ts';
import { libraryOf, WORKSPACE_LIBRARY } from '../../bundles/repo.ts';
import { SETTINGS_ID, stored } from '../../bundles/workspace.ts';
import { FUNCTION_INFO } from '../../registry/function-info.ts';
import type { ObjectStore } from '../object-store.ts';

/** Whether the workspace's library still has the default name, `workspace`, and, where it has, whether the workspace has bricks of its own. */
export async function libraryState(store: ObjectStore, appLibraries: Iterable<string>): Promise<{ unnamed: boolean; bricks: boolean }> {
  let object: JsonObject | null | undefined;
  try {
    ({ object } = await store.get(USER_SETTINGS, SETTINGS_ID));
  } catch (err) {
    if (!(err instanceof RpcError && err.code === Code.NOT_FOUND)) {
      throw err;
    }
  }
  const settings = object === undefined ? undefined : stored(UserSettingsSchema, USER_SETTINGS, object);
  const unnamed = libraryOf(settings, appLibraries) === WORKSPACE_LIBRARY;
  return { unnamed, bricks: unnamed && (await store.list(FUNCTION_INFO)).length > 0 };
}

/** Where the workspace is kept: the place's name, which a new workspace's library is named from, and whether others reach it. */
export interface LibraryPlace {
  /** A repo's path, such as `ada/dagboards`, or a folder's name. */
  name: string;
  /** Whether others reach it: a repo, or a cloud drive's folder, but for the subscriber's account. */
  shared: boolean;
}

/** The name the workspace's library takes in a place, as placeLibrary gives it for the service's store. */
export type PlaceLibrary = (place: LibraryPlace) => Promise<string | undefined>;

/**
 * The name the workspace's library takes in `place` where neither the user's settings nor the
 * place name one: `asked`, the name the user gave, which must be a Python package's in lower case
 * and none of `appLibraries`, or else INVALID_ARGUMENT; for a new workspace, one with no bricks of
 * its own, a name from the place's (libraryNameFor). Undefined where the settings name the library
 * already, and for a workspace with bricks whose library still has the default name, which keeps it
 * in a place no one else reaches. In a place others reach, that's FAILED_PRECONDITION: the user
 * names the library first.
 */
export async function placeLibrary(store: ObjectStore, place: LibraryPlace, asked: unknown, appLibraries: Iterable<string>): Promise<string | undefined> {
  const reserved = [...appLibraries];
  if (asked !== undefined) {
    if (typeof asked !== 'string' || !isPackageName(asked) || asked === WORKSPACE_LIBRARY || reserved.includes(asked)) {
      throw new RpcError(
        Code.INVALID_ARGUMENT,
        `${JSON.stringify(asked)} can't name the library: a library's name has lower-case letters, digits and _, doesn't start with a digit, isn't one of Python's keywords, and isn't workspace or one of the app's libraries`,
      );
    }
    return asked;
  }
  const { unnamed, bricks } = await libraryState(store, reserved);
  if (!unnamed) {
    return undefined;
  }
  if (!bricks) {
    return libraryNameFor(place.name, reserved);
  }
  if (place.shared) {
    throw new RpcError(
      Code.FAILED_PRECONDITION,
      `The workspace's library is still called ${WORKSPACE_LIBRARY}, as everyone's is until they name it: give it a name before keeping the workspace where others can reach it`,
    );
  }
  return undefined;
}
