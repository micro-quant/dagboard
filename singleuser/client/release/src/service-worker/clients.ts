// Which release each client runs, which the state keeps by client id. A navigation names the
// release of the window it starts, and a worker's script request names its window's release for
// the worker; a client keeps its release while it runs, and the caches of the releases no client
// runs are dropped.

/**
 * How long a client that a navigation or a worker's script request names keeps its release
 * before it's seen running: until it makes a request, or clients.matchAll() lists it, which it
 * does only once the client runs. Once seen, a client keeps its release until it's gone.
 */
export const NEW_CLIENT_GRACE = 5 * 60_000;

/** The release a client runs, when it was named, and whether it was seen running. */
export interface TrackedClient {
  release: string;
  since: number;
  listed?: boolean;
}

/**
 * Marks a client that makes a request as seen running, as clients.matchAll() would list it.
 * Whether that changed anything, which the state then saves.
 */
export function markRunning(clients: Record<string, TrackedClient>, clientId: string): boolean {
  const client = clients[clientId];
  if (client === undefined || client.listed) {
    return false;
  }
  client.listed = true;
  return true;
}

/**
 * Brings the clients up to date with those `live`, the ids that clients.matchAll() listed at
 * `time`: marks a live one seen, and forgets one gone after it was seen or past its grace, and
 * one whose release `isKnown` no longer has. Whether that changed anything.
 */
export function settleClients(clients: Record<string, TrackedClient>, live: ReadonlySet<string>, time: number, isKnown: (release: string) => boolean): boolean {
  let changed = false;
  for (const [id, client] of Object.entries(clients)) {
    if (live.has(id) && !client.listed) {
      client.listed = true;
      changed = true;
    } else if ((!live.has(id) && (client.listed || time - client.since > NEW_CLIENT_GRACE)) || !isKnown(client.release)) {
      delete clients[id];
      changed = true;
    }
  }
  return changed;
}

/** The releases whose caches stay: the current one, those being precached, and each one a client runs. */
export function keptReleases(current: string | null, installing: Iterable<string>, clients: Record<string, TrackedClient>): Set<string | null> {
  return new Set([current, ...installing, ...Object.values(clients).map((client) => client.release)]);
}
