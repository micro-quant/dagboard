// What an import writes, refreshed after ui-core's imports, a conversion's and a source's, and
// after an edition's own imports, such as the single-user gallery's samples. A workspace's bundle
// also writes the user's settings.
import type { QueryClient } from '@tanstack/react-query';

// The dagboards' list, the dagboards, their snapshots, their pictures, where they came
// from, the library they were built with and the libraries they wait on, with the list of the sources the user
// added, the bricks' list and the bricks, and the outside widget packages installed
const IMPORTED_QUERIES = [
  ['dashboard-search-data'],
  ['dashboard'],
  ['dashboard-snapshot'],
  ['dashboard-preview'],
  ['dagboard-source'],
  ['dagboard-sources'],
  ['library-note'],
  ['needed-libraries'],
  ['functions'],
  ['function'],
  ['installed-widgets'],
];

/**
 * Refreshes what an import wrote: the queries not shown are dropped, as the savers drop the lists,
 * and those shown read again.
 */
export function refreshImported(queryClient: QueryClient) {
  for (const queryKey of IMPORTED_QUERIES) {
    queryClient.removeQueries({ queryKey, type: 'inactive' });
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** Reads the user's settings again, after an import that wrote them. */
export function refreshImportedSettings(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['user-settings'] });
}
