// The page a load shows in the app's place when Settings → Privacy's Delete your data couldn't
// finish, since another tab of the app keeps the workspace's databases open. It's plain text in
// the root, as the app hasn't started, with a button that tries again.
import { removeSplash } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import { t } from '@microquant/model/core/i18n/locale';

export function showClearBlocked(root: HTMLElement | null = document.getElementById('root')): void {
  if (root === null) return;
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'max-width:480px;margin:96px auto;padding:0 24px;font:16px/1.5 system-ui,sans-serif';
  const text = document.createElement('p');
  text.textContent = t("Close the app's other tabs to finish deleting your data, then try again.");
  const again = document.createElement('button');
  again.type = 'button';
  again.textContent = t('Try again');
  again.addEventListener('click', () => location.reload());
  box.append(text, again);
  root.replaceChildren(box);
  // index.html's splash covers the page until the app's first page replaces it, which never comes
  removeSplash(root.ownerDocument);
}
