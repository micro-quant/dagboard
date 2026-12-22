// The app's scope: one workspace, the monoserver's, so one fixed org and bucket that no
// URL or link names. The monoserver's runtime catalogue matches _root. The default sources'
// libraries, where the build has them, are named short, `<library>/<module.path>`, as the
// monoserver names them.
import { LIBRARY_BUCKET, PRIVATE_BUCKET, refId, refOfRoute, ROOT_ORG, routeFor, type Ref } from '@microquant/contracts/names';
import { libraryBrickForms, sourceBrickId } from '@microquant/contracts/sources';
import type { Scope, ScopeLinks } from '@microquant/ui-core/core/tenant/scope.ts';
import { functionNameToInfo, functionRef } from '@microquant/ui-core/functions/utils/fn-utils.ts';
import { defaultLibraries } from './default-sources.ts';
import { HOME_PATH } from './home-path.ts';

const ORGS = {
  org: ROOT_ORG,
  rootOrg: ROOT_ORG,
  privateBucket: PRIVATE_BUCKET,
} satisfies Omit<Scope, 'links'>;

/**
 * The app's links, @microquant/contracts/names' pages for a user with no handle:
 * the user's own dagboard is /dagboards/<id> and brick /bricks/<name>, a built-in brick
 * /microquant/<library>/bricks/<module.path>, and a default source's library's brick
 * /<library>/bricks/<module.path>, as a source's, so no link names _private or _root. The app has the
 * one org, whichever a dagboard's link names. The preview of a dagboard from outside the app is
 * /preview/<id>, and a link that opens one where it lives, /open?src=…, as
 * @microquant/contracts' openLink writes it.
 */
export const APP_LINKS: ScopeLinks = {
  home: () => HOME_PATH,
  dashboards: () => '/dagboards',
  dashboard: (_org, bucket, dashboardId) => routeFor({ kind: 'dagboard', org: ORGS.org, bucket, name: dashboardId }),
  storedDashboard: (_org, bucket, dashboardId) => routeFor({ kind: 'dagboard', org: ORGS.org, bucket, name: dashboardId }),
  untrustedPreview: (dashboardId) => `/preview/${encodeURIComponent(dashboardId)}`,
  function: (fnInfo) => routeFor(functionRef(fnInfo)),
  pagePath,
};

export const APP_SCOPE: Scope = { ...ORGS, shortLibraries: defaultLibraries(), links: APP_LINKS };

// A page as studio's paths name it, which tells ui-core the page that's open: the dagboard list,
// a dagboard or a brick
function pagePath(pathname: string): string {
  if (pathname === '/dagboards') {
    return '/dashboards';
  }
  const ref = refOfRoute(pathname);
  if (ref === undefined) {
    return pathname;
  }
  return ref.kind === 'dagboard' ? `/dashboards/${ref.bucket}/${ref.name}` : `/functions/${brickIdOfRef(ref)}`;
}

/**
 * The id of the brick at a brick page's `ref`. A bucket of the root org's other than the private
 * one and the libraries' is a source's the user added beside the workspace, or a default source's
 * library, whose brick is `<namespace>/<module.path>`; any other brick's is its stored id.
 */
export function brickIdOfRef(ref: Ref): string {
  return ref.org === ROOT_ORG && ref.bucket !== PRIVATE_BUCKET && ref.bucket !== LIBRARY_BUCKET && ref.environment === undefined
    ? sourceBrickId(ref.bucket, ref.name)
    : refId(ref);
}

/**
 * The id of the brick at the earlier /functions/<path>, which redirects to its page. A path whose
 * first part is the private bucket, or names an org and bucket, is the id itself, as the earliest
 * /functions/_root.lib/<library>/<module.path> is. Any other is a library's brick.
 */
export function brickIdOf(path: string): string {
  const [first = ''] = path.split('/');
  return first === ORGS.privateBucket || first.includes('.') ? path : `${ROOT_ORG}.${LIBRARY_BUCKET}/${path}`;
}

/**
 * The page of the brick with the id `id`, in either form of a library brick's id: a brick of a
 * library that `scope` names short is at /<library>/bricks/<module.path>, as a source's, and
 * any other at its own page.
 */
export function brickPageOf(id: string, scope: Scope = APP_SCOPE): string {
  const short = libraryBrickForms(scope.shortLibraries ?? []).short(id);
  return scope.links.function(functionNameToInfo(short, scope));
}

/**
 * Where the page of `ref` moved, or undefined where it didn't: a built-in brick's earlier page,
 * /microquant/<library>/bricks/<module.path>, is at /<library>/bricks/<module.path> once its
 * library is a default source's, which `scope` names short.
 */
export function movedBrickPage(ref: Ref | undefined, scope: Scope = APP_SCOPE): string | undefined {
  if (ref?.kind !== 'function' || ref.org !== ROOT_ORG || ref.bucket !== LIBRARY_BUCKET || ref.environment === undefined) {
    return undefined;
  }
  return scope.shortLibraries?.includes(ref.environment) ? brickPageOf(refId(ref), scope) : undefined;
}
