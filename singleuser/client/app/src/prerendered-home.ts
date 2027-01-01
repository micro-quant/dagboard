// The first visit's home, prerendered into index.html by the build (vite/prerender-home.ts):
// it shows from the first paint at the app's home, over the app, until the app's own home has
// loaded. Then the app takes over, once a press on the copy has ended, so its click isn't lost: the
// copy goes, and what the visitor typed into its prompt, with the focus and the caret, moves to the
// app's prompt at once, so no key is lost; and if the visitor pressed Enter to send it,
// the app's Go sends it, once Go takes it. A page other than the home takes over too,
// since the copy is only the home's. Once the home has shown dagboards, the page keeps no copy, even
// before a Service Worker controls it. It imports nothing, since the build's plugin reads its ids.

/** The id of index.html's copy of the home, which its inline script removes where it isn't shown. */
export const PRERENDERED_HOME_ID = 'prerendered-home';

/** What the app keeps in localStorage once the home has shown the dagboards: `off`, for no copy. */
export const PRERENDERED_HOME_KEY = 'microquant.prerendered-home';

/**
 * Keeps whether the home showed the `welcome`, which the copy is, or the dagboards, so that the next
 * page keeps the copy only for the welcome.
 */
export function rememberHome(welcome: boolean, storage: () => Storage = () => localStorage): void {
  try {
    if (welcome) {
      storage().removeItem(PRERENDERED_HOME_KEY);
    } else {
      storage().setItem(PRERENDERED_HOME_KEY, 'off');
    }
  } catch {
    // Without storage, the copy shows until a Service Worker controls the page
  }
}

/** The app's own prompt, in the page's root. */
const OWN_PROMPT = '#root [data-prompt] textarea';

/** The app's prompt's Go, which sends its text. */
const OWN_GO = '#root [data-prompt] button[aria-label="Go"]';

/** How long the takeover waits for the app's Go to take the text sent from the copy, in ms. */
export const GO_WAIT = 5_000;

/** Clicks the app's Go once it's enabled, within GO_WAIT of `since`. */
function pressGo(doc: Document, since = Date.now()): void {
  const go = doc.querySelector<HTMLButtonElement>(OWN_GO);
  if (go !== null && !go.disabled) {
    go.click();
  } else if (Date.now() - since < GO_WAIT) {
    setTimeout(() => pressGo(doc, since), 50);
  }
}

/** What the takeover gives the app's prompt: app-shell's usePromptText's state. */
interface PromptText {
  text: string;
  setText(text: string): void;
}

/**
 * Removes the copy of the home, if it's there, once a press on it has ended (vite/prerender-home.ts's
 * data-pressed), and gives `prompt` what was typed into its prompt, which the app's Go then sends if
 * the visitor sent it from the copy (data-go).
 */
export function takeOverPrerenderedHome(prompt: PromptText, doc: Document = document): void {
  const copy = doc.getElementById(PRERENDERED_HOME_ID);
  if (copy === null) {
    return;
  }
  if (copy.hasAttribute('data-pressed')) {
    afterPress(copy, doc, () => handOver(copy, prompt, doc));
  } else {
    handOver(copy, prompt, doc);
  }
}

/** The events that may end a press on the copy, on the document, before its target sees them. */
const PRESS_ENDS = ['pointerup', 'pointercancel', 'pointermove'] as const;

/**
 * Calls `then` once the press on `copy` has ended and its click has gone, marking the copy with
 * data-taking-over until then: a copy removed between the press and the release would leave the
 * click nowhere. The press ends with its release or its cancel, or, for a release that the page
 * didn't see, such as one outside the window, with the pointer's next move with no button down.
 * It waits for those and for no set time: on a busy page, the release can come, or be handled, after
 * any such time, and a copy removed then would lose its click.
 */
function afterPress(copy: HTMLElement, doc: Document, then: () => void): void {
  copy.setAttribute('data-taking-over', '');
  const end = (event: Event) => {
    // A move with a button down is the press going on
    if (event.type === 'pointermove' && (event as MouseEvent).buttons !== 0) {
      return;
    }
    for (const type of PRESS_ENDS) {
      doc.removeEventListener(type, end, true);
    }
    // After the release's click, which follows its pointerup in the same task
    setTimeout(then, 0);
  };
  for (const type of PRESS_ENDS) {
    doc.addEventListener(type, end, true);
  }
}

/** Removes `copy`, unless it's gone already, and gives `prompt` what was typed into its prompt. */
function handOver(copy: HTMLElement, prompt: PromptText, doc: Document): void {
  if (!copy.isConnected) {
    return;
  }
  const field = copy.querySelector('textarea');
  const text = field?.value ?? '';
  const focused = field !== null && doc.activeElement === field;
  const caret = field === null ? undefined : [field.selectionStart, field.selectionEnd, field.selectionDirection] as const;
  const sent = copy.hasAttribute('data-go');
  const handed = text.trim() !== '' && prompt.text === '';
  const own = doc.querySelector<HTMLTextAreaElement>(OWN_PROMPT);
  copy.remove();
  if (handed) {
    // In the app's prompt at once, so that a key typed before React shows the text adds to it
    if (own !== null) {
      own.value = text;
    }
    prompt.setText(text);
    if (sent) {
      pressGo(doc);
    }
  }
  if (focused && caret !== undefined) {
    const focus = (target: HTMLTextAreaElement) => {
      target.focus();
      target.setSelectionRange(...caret);
    };
    // In the task that removes the copy, so that no key typed meanwhile is lost, or once
    // the app's prompt is there
    if (own !== null) {
      focus(own);
    } else {
      requestAnimationFrame(() => {
        const later = doc.querySelector<HTMLTextAreaElement>(OWN_PROMPT);
        if (later !== null) {
          focus(later);
        }
      });
    }
  }
}

/** What takeOverOnOtherPages() reads of the router: when a page has rendered, and where. */
interface RenderedPages {
  subscribe(event: 'onRendered', listener: (event: { toLocation: { pathname: string } }) => void): () => void;
}

/** Calls `takeOver` once a page other than the home, at `home`, has rendered. */
export function takeOverOnOtherPages(router: RenderedPages, home: string, takeOver: () => void): () => void {
  return router.subscribe('onRendered', ({ toLocation }) => {
    if (toLocation.pathname !== home) {
      takeOver();
    }
  });
}
