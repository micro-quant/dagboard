// The browser's refusal of a write for want of storage, and the reason its refusal carries,
// STORAGE_FULL, which the app says in the user's language.

/** The domain of the google.rpc.ErrorInfo that the refusals of the browser's own storage carry. */
export const BROWSER_STORAGE_ERROR_DOMAIN = 'singleuser.browser-storage';
/**
 * RESOURCE_EXHAUSTED: the browser refused a write because the site has used all the storage it
 * may keep, as in a private window, whose limit is small, or on a device short of space.
 */
export const STORAGE_FULL = 'STORAGE_FULL';

/**
 * Whether `err` is the browser's refusal of a write for want of storage: a QuotaExceededError,
 * as IndexedDB, the Cache API and Web Storage reject with, or any DOMException of that name or
 * with its legacy code, 22. Its message is often empty, so it says nothing to show.
 */
export function isQuotaExceeded(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { name, code } = err as { name?: unknown; code?: unknown };
  return name === 'QuotaExceededError' || (code === 22 && typeof DOMException !== 'undefined' && err instanceof DOMException);
}
