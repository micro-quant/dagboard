// The lock a folder's syncs run under, so one tab syncs at a time: the driver runs each sync, each
// choice of a folder or of the browser, each change to the folder's git history and each read of
// the folder after a sync under it, from its first read of what the device keeps to its last write,
// and the other tabs' syncs wait for it. A source kept in a folder of its own has a lock of its own, by
// name, so its syncs never wait for the workspace's.

import { DEVICE_DATABASE } from '../device.ts';

/** A Web Lock for a folder's syncs on the device, the workspace's by default, or a queue in this tab where the browser has no Web Locks. */
export function webLock(name = `${DEVICE_DATABASE}/sync`): <T>(task: () => Promise<T>) => Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks !== undefined) {
    return async (task) => locks.request(name, task);
  }
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const run = tail.then(task);
    tail = run.catch(() => {});
    return run;
  };
}
