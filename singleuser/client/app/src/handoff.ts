// The hand-off: what a page of ours on another origin gives the app's /new in its
// fragment (@microquant/contracts/handoff): the hosted connector's chat frame's "Open in
// dagboard.ai", or the site's landing page, on the app's own origin. The text goes
// in the prompt, with the provider for Link AI; a file the hand-off page kept (vite/handoff-page.ts)
// goes in the conversion, with the text as its prompt. Any page can link to /new, so nothing goes to the
// AI vendor from here: the prompt waits for Go, or Link AI's Start building, and the conversion
// for Convert.
import { usePromptText } from '@microquant/app-shell/Prompt.tsx';
import { AI_VENDORS, type AiVendor } from '@microquant/contracts/assistant';
import { HANDOFF_DB, HANDOFF_FILE_TTL_MS, HANDOFF_STORE, readHandOff, type KeptFile } from '@microquant/contracts/handoff';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/**
 * Takes the file that the hand-off page kept under `id`, and drops every file it kept: null when
 * there's none by that id, or it waited longer than HANDOFF_FILE_TTL_MS, or the browser's storage
 * fails. `now` is in ms since the epoch.
 */
export async function takeHandedOff(id: string, now = Date.now()): Promise<File | null> {
  try {
    const opening = indexedDB.open(HANDOFF_DB, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(HANDOFF_STORE, { keyPath: 'id' });
    const db = await done(opening);
    try {
      const tx = db.transaction(HANDOFF_STORE, 'readwrite');
      const completed = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      const store = tx.objectStore(HANDOFF_STORE);
      // In order: the get reads the file before the clear drops it
      const getting = store.get(id) as IDBRequest<KeptFile | undefined>;
      store.clear();
      const [kept] = await Promise.all([done(getting), completed]);
      return kept !== undefined && now - kept.at <= HANDOFF_FILE_TTL_MS ? new File([kept.bytes], kept.name, { type: kept.type }) : null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/** The provider `name` is, if the app links it. */
const vendorOf = (name: string | undefined): AiVendor | undefined => AI_VENDORS.find((vendor) => vendor === name);

/** Gives the prompt or the conversion what the fragment `hash`, with or without its #, hands off. */
export async function receiveHandOff(hash: string): Promise<void> {
  const { prompt = '', provider, file, draft } = readHandOff(hash);
  if (file !== undefined) {
    const code = await takeHandedOff(file);
    useOverlayStore.getState().setActiveOverlay({ type: 'convertCode', handedOff: { code, prompt } });
    return;
  }
  if (prompt !== '') {
    usePromptText.setState({ text: prompt, handedOff: { vendor: vendorOf(provider), ...(draft && { draft }) } });
  }
}
