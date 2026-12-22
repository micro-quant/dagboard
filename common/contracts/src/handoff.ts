// A hand-off to the app from a page of ours on another origin: what it gives the app.
// It serves "Open in dagboard.ai" from the hosted connector's chat frame, and the prompt of the
// site's landing page.
// The app's HANDOFF_PATH takes a fragment, which never reaches a host's logs: a text, an AI
// provider, and the id of a file. A file can't cross in a URL, and the app's pages are cross-origin
// isolated, so a window another origin opens on them loses its opener. Safari gives a frame of the
// app on another site storage of its own, so a frame can't take the file either. The other page
// opens the app's HANDOFF_PAGE_FILE in a new tab instead, the one page of the app that keeps its
// opener, with the text in its fragment, and posts it the file: the page keeps the file's bytes in
// the app origin's IndexedDB, where the app's own pages read, and opens HANDOFF_PATH with its id.
//
// Both ends are here because the app and the pages that hand off to it may share only the contracts.

/** The app's page that takes a hand-off, at the app's base: `<app>new#<handOffFragment()>`. */
export const HANDOFF_PATH = 'new';

/** The app's page that takes a file from the page that opens it in a new tab, at the app's base. */
export const HANDOFF_PAGE_FILE = 'handoff.html';

/** What the other page gives the app. */
export interface HandOff {
  /** What the user typed: the dagboard to build, or, with a file, what to ask of its conversion. */
  prompt?: string;
  /** The AI provider the user picked, an `AiVendor` (assistant.ts) the app may not know. */
  provider?: string;
  /** The id under which the hand-off page keeps the file the user gave. */
  file?: string;
  /**
   * Whether the prompt only waits in the field for the user to send it, as from the landing page,
   * rather than asking for an AI at once where none is set up.
   */
  draft?: boolean;
}

/** The longest prompt a hand-off carries, in characters, which keeps its URL under every browser's limit. */
export const MAX_HANDOFF_PROMPT = 8_000;

/** The fragment, without its `#`, that gives the app `handOff`. */
export function handOffFragment({ prompt, provider, file, draft }: HandOff): string {
  const params = new URLSearchParams();
  if (file) params.set('file', file);
  if (provider) params.set('provider', provider);
  if (draft) params.set('draft', '1');
  if (prompt) params.set('prompt', prompt.slice(0, MAX_HANDOFF_PROMPT));
  return params.toString();
}

/** The hand-off that `fragment`, with or without its `#`, gives: only what it names, and the prompt no longer than MAX_HANDOFF_PROMPT. */
export function readHandOff(fragment: string): HandOff {
  const params = new URLSearchParams(fragment.replace(/^#/, ''));
  const handOff: HandOff = {};
  const prompt = params.get('prompt')?.trim().slice(0, MAX_HANDOFF_PROMPT);
  if (prompt) handOff.prompt = prompt;
  const provider = params.get('provider');
  if (provider) handOff.provider = provider;
  const file = params.get('file');
  if (file) handOff.file = file;
  if (params.get('draft') === '1') handOff.draft = true;
  return handOff;
}

/** The page to its opener, once it takes files: `{ type }`. */
export const HANDOFF_READY = 'mq-handoff:ready';
/** The opener to the page: `{ type, file }`, the `File` itself. */
export const HANDOFF_GIVE = 'mq-handoff:give';
/** The page to its opener, once it keeps the file, as it opens HANDOFF_PATH: `{ type, id }`. */
export const HANDOFF_KEPT = 'mq-handoff:kept';
/** The page to its opener, when it doesn't keep the file, as it closes: `{ type, reason }`, a sentence the opener can show. */
export const HANDOFF_REFUSED = 'mq-handoff:refused';

/** What the page posts its opener. */
export type HandOffAnswer =
  | { type: typeof HANDOFF_READY }
  | { type: typeof HANDOFF_KEPT; id: string }
  | { type: typeof HANDOFF_REFUSED; reason: string };

/** The app origin's IndexedDB database where the page keeps the file, apart from the workspace's. */
export const HANDOFF_DB = 'microquant-handoff';
/** Its one object store, of `KeptFile`s by `id`, which holds the last file only. */
export const HANDOFF_STORE = 'files';

/**
 * A file the page keeps for the app: its bytes, name and type apart, since WebKit stores no Blob
 * in IndexedDB in a private session, as Safari's private windows and Playwright's contexts are.
 */
export interface KeptFile {
  id: string;
  bytes: ArrayBuffer;
  name: string;
  type: string;
  /** When the page kept it, in ms since the epoch. */
  at: number;
}

/** How long a kept file waits for the app, in ms, after which neither the page nor the app keeps it. */
export const HANDOFF_FILE_TTL_MS = 10 * 60 * 1000;
