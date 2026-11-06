import type { FunctionInfo } from '../../functions/utils/fn-utils.ts';

/**
 * The tenant that shared code works in: one org and its private bucket. Shared code reads it with
 * `useScope()` instead of reading the hostname, the URL or the org constants itself. Each edition
 * provides its own, which may carry fields of the edition's for the edition's own code.
 */
export interface Scope {
  /** The org the user is working in. */
  org: string;
  /**
   * The org that holds the private bucket, whose home the Home buttons open: `org`, where the edition
   * has one org.
   */
  rootOrg: string;
  /** The private bucket, in `rootOrg`. */
  privateBucket: string;
  /**
   * The org value that the lists of dagboards, bricks and runtimes ask the backend for. Without it,
   * `org`.
   */
  listing?: string;
  /** The org value that the assistant works in, and whose AI credits it shows. Without it, `org`. */
  assistant?: string;
  /** The org whose appearance the app shows. Without it, `org`. */
  appearance?: string;
  /**
   * The libraries whose bricks the edition names `<library>/<module.path>`, as a source's, rather
   * than by their stored ids, `<rootOrg>.lib/<library>/<module.path>`: the single-user edition's
   * default sources' libraries, such as `brickutils`. They're still the app's libraries, which
   * every dagboard may use. Without it, none.
   */
  shortLibraries?: readonly string[];
  /** Builds the links to the shared pages, in the form the edition's router takes. */
  links: ScopeLinks;
}

/** Links to the pages that shared code opens. Each edition builds them for its own router. */
export interface ScopeLinks {
  /** The home page of `org`, or of the current org when it is left out. */
  home(org?: string): string;
  /** The dagboard list. */
  dashboards(): string;
  /** A dagboard. `org` is the org it opens in; undefined means `rootOrg`. */
  dashboard(
    org: string | undefined,
    bucket: string,
    dashboardId: string
  ): string;
  /**
   * A dagboard stored in `org`, opened where the user works, as the dagboard list and the New Dagboard
   * entries open it, which can be in an org other than `org`.
   */
  storedDashboard(org: string, bucket: string, dashboardId: string): string;
  /**
   * The preview of a dagboard of the bundle from outside that the app holds, which runs in
   * its sandbox, in an edition with bundles.
   */
  untrustedPreview?(dashboardId: string): string;
  /** A function's page. */
  function(fnInfo: FunctionInfo): string;
  /**
   * The page of a pathname as studio's paths name it, which tells shared code which page is open:
   * without the org segment that studio's links add, `/dashboards/shared/prices` for
   * `/acme/dashboards/shared/prices`; and `/dashboards/<bucket>/<id>` or `/functions/<id>` for an
   * edition's own paths of a dagboard or a brick.
   */
  pagePath(pathname: string): string;
}

/** The org value a listing asks for: the scope's `listing`, or its org. */
export function listingOrg(scope: Scope): string {
  return scope.listing ?? scope.org;
}
