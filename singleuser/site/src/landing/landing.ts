// The landing page's script. The hero's prompt hands what the visitor typed to the app, whose home
// shows it in its own prompt, ready to send: nothing is sent anywhere from here. The sections under
// the hero load their part once the visitor scrolls (islands.tsx).
import { handOffFragment, HANDOFF_PATH, MAX_HANDOFF_PROMPT } from '@microquant/contracts/handoff';
import { RETURNING_KEY } from '../../../client/app/src/home-path.ts';

/** The app's address that opens its home with `text` in the prompt, as a draft for the visitor to send. */
export const promptUrl = (text: string): string => `/${HANDOFF_PATH}#${handOffFragment({ prompt: text, draft: true })}`;

/** Whether this device has opened the app, and so is here from one of its own pages. */
function returning(): boolean {
  try {
    return localStorage.getItem(RETURNING_KEY) !== null;
  } catch {
    return false;
  }
}

/** Starts the hero's prompt in `form`: Enter or its button leaves for the app through `go`, or stays on the prompt while it's empty. */
export function startPrompt(form: HTMLFormElement, go: (url: string) => void): void {
  const field = form.querySelector('textarea')!;
  const button = form.querySelector('button')!;
  field.maxLength = MAX_HANDOFF_PROMPT;
  const update = () => {
    button.disabled = field.value.trim() === '';
    // As tall as its text, up to the stylesheet's max-height
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  };
  field.addEventListener('input', update);
  field.addEventListener('keydown', (event) => {
    // An Enter that ends an input method's composition isn't the visitor's to send
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    form.requestSubmit();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = field.value.trim();
    if (text === '') {
      field.focus();
    } else {
      go(promptUrl(text));
    }
  });
  // The browser may bring text back on Back or a reload
  window.addEventListener('pageshow', update);
  update();
}

/** Starts the page: the prompt, the scroll cue, the header, and the sections once the visitor scrolls. */
export function startLanding(doc: Document = document, go: (url: string) => void = (url) => location.assign(url)): void {
  startPrompt(doc.querySelector<HTMLFormElement>('[data-prompt]')!, go);
  if (returning()) {
    doc.querySelector('[data-try]')!.textContent = 'Back to the app';
  }
  // Scrolls without adding #more to the address, which a bookmark would keep
  doc.querySelector('[data-scroll-cue]')!.addEventListener('click', (event) => {
    event.preventDefault();
    doc.getElementById('more')!.scrollIntoView();
  });
  let live = false;
  const scrolled = () => {
    doc.documentElement.toggleAttribute('data-scrolled', window.scrollY > 8);
    if (window.scrollY > 0 && !live) {
      live = true;
      void import('./islands.tsx');
    }
  };
  window.addEventListener('scroll', scrolled, { passive: true });
  scrolled();
}

if (document.querySelector('[data-prompt]') !== null) {
  startLanding();
}
