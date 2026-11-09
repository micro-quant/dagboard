import { isRepoUrl } from '@microquant/ui-core/core/code-import/conversion.ts';
import { useState, type ClipboardEvent, type DragEvent } from 'react';

interface AddFilesOptions {
  files: File[];
  setFiles: (files: File[]) => void;
  setRepo: (repo: string) => void;
  /** Whether a repo's URL converts, as the backend's conversion reads repos. */
  repos: boolean;
}

/**
 * The files and the repo's URL the prompt takes: the files from the + or dropped on the prompt,
 * and a repo's URL alone, pasted or dropped. Keeps whether files are dragged over the prompt, and
 * the name of a folder dropped with the files, which the prompt leaves out, until files are added
 * again.
 */
export function useAddFiles({ files, setFiles, setRepo, repos }: AddFilesOptions) {
  const [dragging, setDragging] = useState(false);
  // A folder dropped with the files, which the prompt leaves out, by its name, until files are added again
  const [folder, setFolder] = useState<string | undefined>(undefined);

  // Each file once, by its name: one added again takes the earlier one's place
  const addFiles = (added: File[], folders: File[] = []) => {
    setFolder(folders[0]?.name);
    const names = new Set(added.map(({ name }) => name));
    setFiles([...files.filter(({ name }) => !names.has(name)), ...added]);
  };

  // A repo's URL alone, pasted or dropped, is the repo to convert, in place of the one before
  const takeRepo = (url: string, event: { preventDefault: () => void }): boolean => {
    if (!repos || !isRepoUrl(url)) {
      return false;
    }
    event.preventDefault();
    setRepo(url.trim());
    return true;
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => takeRepo(event.clipboardData.getData('text/plain'), event);

  const onDragOver = (event: DragEvent) => {
    const { types } = event.dataTransfer;
    if (!types.includes('Files') && !(repos && types.includes('text/uri-list'))) {
      return;
    }
    event.preventDefault();
    setDragging(true);
  };

  const onDragLeave = () => setDragging(false);

  const onDrop = (event: DragEvent) => {
    setDragging(false);
    if (event.dataTransfer.files.length === 0) {
      // A link's URL, the first of the list. Any other link goes in the text where it's dropped
      // on the text area, as text does, and nowhere else, since the browser would open it in the tab
      const url = event.dataTransfer.getData('text/uri-list').split(/\r?\n/).find((line) => line !== '' && !line.startsWith('#')) ?? '';
      if (!takeRepo(url, event) && !(event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
    // A folder comes as a file the browser can't read, which the list's entries tell apart
    const items = [...(event.dataTransfer.items ?? [])].filter(({ kind }) => kind === 'file');
    const isFolder = (index: number) => items[index]?.webkitGetAsEntry?.()?.isDirectory === true;
    const dropped = [...event.dataTransfer.files];
    addFiles(
      dropped.filter((_, index) => !isFolder(index)),
      dropped.filter((_, index) => isFolder(index))
    );
  };

  return { dragging, folder, setFolder, addFiles, onPaste, onDragOver, onDragLeave, onDrop };
}
