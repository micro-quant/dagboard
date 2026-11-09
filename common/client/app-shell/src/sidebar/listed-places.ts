// Where the sidebar's lists of dagboards and bricks look, so that a starred one they don't have is
// gone: the org the user works in, the private bucket, and the sources the app can read now. A
// starred one elsewhere, such as another org's, or one of a source that the app can't read until
// the user signs in to its drive again, may still be there, so its star stays.
import { parseRef } from '@microquant/contracts/names';
import { BROWSER_BUCKET, BROWSER_NAMESPACE, type Source } from '@microquant/contracts/sources';
import type { Scope } from '@microquant/ui-core/core/tenant/scope.ts';
import { favoriteDashboardKey } from '@microquant/ui-core/core/user-settings/index.ts';

/** Whether the lists look where a favorite is: a dagboard's, by its `dashboard:…` key, or a brick's, by its id. */
export interface ListedPlaces {
  dagboard(favorite: string): boolean;
  brick(id: string): boolean;
}

/** The start of the favorites' keys of the dagboards in a bucket. */
const dagboardsIn = (org: string, bucket: string) => favoriteDashboardKey(org, bucket, '');

/**
 * Where the lists look in `scope`, given `sources`, the backend's sources, or undefined for a
 * backend without them. A source's dagboards and bricks are the root org's, in the bucket its
 * namespace names, the browser workspace's in the private bucket.
 */
export function listedPlaces(scope: Scope, sources: readonly Source[] | undefined): ListedPlaces {
  const { org, rootOrg, privateBucket } = scope;
  // The buckets of the sources that the app can't read now, which the lists leave out: a default
  // source's libraries' too, whose bricks are `<library>/<module.path>`, such as the samples' R library's
  const unread = (sources ?? [])
    .filter((source) => source.status.error !== undefined)
    .flatMap((source) => [source.namespace === BROWSER_NAMESPACE ? BROWSER_BUCKET : source.namespace, ...(source.libraries ?? [])]);
  // A brick's id names its bucket alone, as a source's and the private bucket's do, or after its org
  const brickIn = (id: string, bucket: string) => id.startsWith(`${bucket}/`) || id.startsWith(`${rootOrg}.${bucket}/`);
  return {
    dagboard: (favorite) =>
      !unread.some((bucket) => favorite.startsWith(dagboardsIn(rootOrg, bucket))) &&
      (favorite.startsWith(`dashboard:${org}.`) || favorite.startsWith(dagboardsIn(rootOrg, privateBucket))),
    brick: (id) => !unread.some((bucket) => brickIn(id, bucket)) && (brickIn(id, privateBucket) || brickOrg(id, rootOrg) === org),
  };
}

/** The org of a brick's id: the one it names, or else the root org's, whose sources' bricks name none. */
function brickOrg(id: string, rootOrg: string): string {
  try {
    return parseRef(id).org;
  } catch {
    return rootOrg;
  }
}
