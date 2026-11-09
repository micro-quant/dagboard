import type { Backend } from '@microquant/api-core';
import type { QueryClient } from '@tanstack/react-query';

/** What the router gives every route's loader. */
export interface RouterContext {
  queryClient: QueryClient;
  backend: Backend;
  /**
   * Whether the router has yet to load the page the app opened at, where Settings → Home's start
   * page applies, and whether that page is the home, until the home has shown it.
   */
  opening: { now: boolean; home: boolean };
}
