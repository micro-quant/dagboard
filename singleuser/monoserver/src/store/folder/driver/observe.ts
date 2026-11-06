// The browser's reports of a folder's changes, which let a tab sync soon after the user edits a
// file in the folder, rather than at the next interval. Only a folder on the device has them, and
// only where the browser has FileSystemObserver.

import type { FolderHandle } from '../handles.ts';

/** Watches a folder and the folders in it, calling `changed` on each change, and answers with the stop. */
export type ObserveFolder = (folder: FolderHandle, changed: () => void) => Promise<() => void>;

// FileSystemObserver, which only some Chromium releases have, and TypeScript doesn't know yet
interface FileSystemObserverLike {
  observe(handle: FolderHandle, options: { recursive: boolean }): Promise<void>;
  disconnect(): void;
}

/** Watches a folder with FileSystemObserver, recursively, or null where the browser hasn't it. */
export function folderObserver(): ObserveFolder | null {
  const Observer = (globalThis as { FileSystemObserver?: new (callback: () => void) => FileSystemObserverLike }).FileSystemObserver;
  if (Observer === undefined) {
    return null;
  }
  return async (folder, changed) => {
    const observer = new Observer(() => changed());
    await observer.observe(folder, { recursive: true });
    return () => observer.disconnect();
  };
}
