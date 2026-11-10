// The page a load shows in the app's place when the browser blocks the site from storing data, as
// it does when the user blocks cookies and site data, for every site or for this one. The app keeps
// the workspace in the origin's IndexedDB, and its settings in local storage, so it can't start
// without them: rather than a blank page, or the router's "Something went wrong", the load says
// what's missing and what to do, with a button that tries again. It's plain text in the root, as
// the app hasn't started.
import { removeSplash } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import { t } from '@microquant/model/core/i18n/locale';

/** What the check reads of the page: its storage, which a browser that blocks it throws on reading. */
export interface StorageScope {
  readonly localStorage: Storage | null;
  readonly indexedDB?: IDBFactory | null;
}

/**
 * Whether the browser blocks the site from storing data. A browser that does throws a
 * SecurityError on reading `localStorage`, and refuses to open IndexedDB with it, so reading the
 * one says it for both, at once, without opening a database. A browser with IndexedDB turned off
 * has none to give.
 */
export function storageBlocked(scope: StorageScope = globalThis as unknown as StorageScope): boolean {
  try {
    // `null` where a browser has turned storage off
    void scope.localStorage!.length;
  } catch {
    return true;
  }
  return scope.indexedDB == null;
}

/** Shows, in place of the app, that the browser blocks the site from storing data. */
export function showStorageBlocked(root: HTMLElement | null = document.getElementById('root')): void {
  if (root === null) return;
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'max-width:480px;margin:96px auto;padding:0 24px;font:16px/1.5 system-ui,sans-serif';
  const text = document.createElement('p');
  text.textContent = t(
    "This browser blocks the site from storing data, and the app keeps your workspace in this browser. Allow this site to save cookies and site data in the browser's settings, then try again.",
  );
  const again = document.createElement('button');
  again.type = 'button';
  again.textContent = t('Try again');
  again.addEventListener('click', () => location.reload());
  box.append(text, again);
  root.replaceChildren(box);
  // index.html's splash covers the page until the app's first page replaces it, which never comes
  removeSplash(root.ownerDocument);
}
