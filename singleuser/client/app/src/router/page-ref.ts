import { encodedPath, refOfRoute, type Ref } from '@microquant/contracts/names';

// The parts of a page's path, as its route's params give them
export interface PageParams {
  owner?: string;
  space?: string;
  dashboardId?: string;
  _splat?: string;
}

// The ref of the page at a route's params, or undefined for a path that isn't a dagboard's or a brick's.
// The router gives the params decoded, so each is encoded again, as routeFor wrote it.
export const pageRef = (section: 'bricks' | 'dagboards', { owner, space, dashboardId, _splat }: PageParams): Ref | undefined =>
  refOfRoute(
    [owner, space, section, dashboardId]
      .filter((part) => part !== undefined)
      .map(encodeURIComponent)
      .concat(_splat === undefined ? [] : [encodedPath(_splat)])
      .join('/'),
  );
