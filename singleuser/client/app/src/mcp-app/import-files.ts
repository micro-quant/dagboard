// The files of the import that start_import begins in an AI client's frame,
// which the app keeps for the import's other operations: each call shows the app in a frame of its
// own, so they're kept in the frame's origin's IndexedDB, in place of the last import's. A frame
// with no IndexedDB keeps them as long as it lives. start_import takes them from the user's pick,
// or from the text the model passes, and the monoserver puts their data files in the workspace's
// and answers their paths, the code file's specialist, and the instructions for importing them.
// With them, it keeps what the import's build_dagboard calls made, which the next one may replace,
// and which a new import starts without.
import type { OperationRunner } from '@microquant/backend-worker';
import type { ImportFile } from '@microquant/contracts/code-import';
import { importFilesProblem, START_IMPORT, type ImportBuilt, type RunOperationResult } from '@microquant/contracts/mcp-app';

/** The import's files, which the app keeps for its operations. */
export interface KeptFiles {
  /** The last import's files, or undefined when none started here. */
  get(): Promise<ImportFile[] | undefined>;
  /** Keeps `files` in place of the last import's, which starts with nothing built. */
  put(files: ImportFile[]): Promise<void>;
  /** What the last import's build_dagboard calls made, or undefined when none ran. */
  built(): Promise<ImportBuilt | undefined>;
  /** Keeps what the last import's build_dagboard calls made, with its files. */
  keepBuilt(built: ImportBuilt): Promise<void>;
}

// What the store keeps under KEY
interface Kept {
  files: ImportFile[];
  built?: ImportBuilt;
}

const DB = 'mcp-app.import';
const STORE = 'files';
const KEY = 'last';

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** The files kept in `indexedDB`: the frame's origin's by default, or the frame's memory without one. */
export function keptFiles(indexedDB: IDBFactory | undefined = windowIndexedDB()): KeptFiles {
  let memory: Kept | undefined;
  // Runs `operation` in a transaction of the store, and resolves once it has completed
  const withStore = async <T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const opening = indexedDB!.open(DB, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    const db = await done(opening);
    try {
      const tx = db.transaction(STORE, mode);
      const completed = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      const [result] = await Promise.all([done(operation(tx.objectStore(STORE))), completed]);
      return result;
    } finally {
      db.close();
    }
  };
  const read = async (): Promise<Kept | undefined> => {
    if (indexedDB === undefined) {
      return memory;
    }
    try {
      const kept = (await withStore('readonly', (store) => store.get(KEY))) as Partial<Kept> | undefined;
      // Frames of an earlier release kept the files alone
      return Array.isArray(kept?.files) ? { files: kept.files, ...(kept.built !== undefined && { built: kept.built }) } : memory;
    } catch {
      return memory;
    }
  };
  const write = async (kept: Kept): Promise<void> => {
    memory = kept;
    if (indexedDB === undefined) {
      return;
    }
    try {
      await withStore('readwrite', (store) => store.put(kept, KEY));
    } catch {
      // A full or refused storage leaves them in the frame's memory
    }
  };
  return {
    get: async () => (await read())?.files,
    put: (files) => write({ files }),
    built: async () => (await read())?.built,
    keepBuilt: async (built) => {
      const kept = await read();
      if (kept !== undefined) {
        await write({ ...kept, built });
      }
    },
  };
}

function windowIndexedDB(): IDBFactory | undefined {
  try {
    return globalThis.indexedDB;
  } catch {
    // A frame with no storage of its own
    return undefined;
  }
}

/**
 * The files start_import's arguments pass as text, as UTF-8, or undefined when they're null, for
 * the user to pick. Throws for arguments that hold neither.
 */
export function filesOfText(args: Record<string, unknown>): ImportFile[] | undefined {
  const { files } = args;
  if (files === null || files === undefined) {
    return undefined;
  }
  if (!Array.isArray(files) || files.some((file) => typeof file?.name !== 'string' || typeof file?.text !== 'string')) {
    throw new Error('files must be null, for the user to pick them, or a list of {name, text}');
  }
  const encoder = new TextEncoder();
  return (files as { name: string; text: string }[]).map(({ name, text }) => ({ name, data: encoder.encode(text) }));
}

/** The files the user picked, with their bytes. */
export const filesOfPick = (picked: readonly File[]): Promise<ImportFile[]> =>
  Promise.all(picked.map(async (file) => ({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) })));

/** Why the files the user picks can't be an import's, or undefined when they can. */
export const pickProblem = (picked: readonly File[]): string | undefined =>
  importFilesProblem(picked.map(({ name, size }) => ({ name, size })), { text: false });

/**
 * Starts the import of `files`, `text` when the model passed them: the monoserver puts their data
 * files in the workspace's and answers their names, sizes and paths, the code file's specialist,
 * and the instructions; then the app keeps them in place of the last import's. Or why they can't
 * be an import's.
 */
export async function startImport(files: ImportFile[], { text }: { text: boolean }, operations: OperationRunner, kept: KeptFiles): Promise<RunOperationResult> {
  const problem = importFilesProblem(files.map(({ name, data }) => ({ name, size: data.byteLength })), { text });
  if (problem !== undefined) {
    return { output: `${START_IMPORT} failed: ${problem}`, isError: true };
  }
  // The files go with the call, so its arguments don't carry their text again
  const result = await operations.run(START_IMPORT, { files: null }, { files });
  if (!result.isError) {
    await kept.put(files);
  }
  return result;
}
