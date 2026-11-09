// The Service Worker's one warning format. What fails in the background, such as a file's
// download or reading the caches, leaves the running release as it is, so it's only logged.

/** Logs that `what` failed with `error`. */
export function warn(what: string, error: unknown): void {
  console.warn(`[release] ${what}:`, error);
}
