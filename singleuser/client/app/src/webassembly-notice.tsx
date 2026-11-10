// The notice when the browser runs no WebAssembly, which Pyodide and webR are built on, so no
// brick can run: Safari's Lockdown Mode turns it off, and so do some browsers' strictest security
// settings. The window starts no host then (workers.ts), and shows the notice once, when a brick
// would first run, and each brick's run details keep their own error, which says the same.
import { t } from '@microquant/model/core/i18n/locale';

/** A brick's error, in the monoserver's words, when the window starts no host for want of WebAssembly. */
export const NO_WEBASSEMBLY =
  "this browser runs no WebAssembly, which bricks run on. Safari's Lockdown Mode and some browsers' strictest security settings turn it off: turn that off for this site, then reload the page";

const NOTICE = 'mq-no-webassembly';

/** Shows the notice, once however often it's called. */
export async function showWebAssemblyNotice(): Promise<void> {
  // As ui-core loads them, lazily
  const { notifications } = await import('@mantine/notifications');
  notifications.hide(NOTICE);
  notifications.show({
    id: NOTICE,
    color: 'red',
    title: t("Bricks can't run in this browser"),
    message: t(
      "This browser runs no WebAssembly, which bricks run on. Safari's Lockdown Mode and some browsers' strictest security settings turn it off: turn that off for this site, then reload the page.",
    ),
    autoClose: false,
  });
}
