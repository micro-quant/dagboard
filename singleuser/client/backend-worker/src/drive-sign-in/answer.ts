// The sign-in's window and the answer from it. The provider sends the sign-in's window back to the
// app's sign-in page, which can't reach the app's window as its opener, since the app's pages are
// cross-origin isolated: it answers on a BroadcastChannel, with the state the sign-in was opened
// with, and closes.
//
// For the same reason, the app's window can't see the sign-in's window closed. It sees itself get
// the focus back, as the sign-in's window closes, or as the user comes back without signing in:
// the sign-in page answers before its window closes, so a sign-in that has no answer
// SIGN_IN_GRACE_MS later, and that the user didn't go back to meanwhile, is given up, so that the
// user can start it again at once.

import { DRIVE_SIGN_IN_CHANNEL } from '@microquant/contracts/storage';
import type { Timers } from './renewal.ts';

/** The window the sign-in opens in: what the port does with window.open's answer. */
export interface SignInWindow {
  location: { replace(url: string): void };
}

/** The channel the sign-in page answers on: what the port uses of a BroadcastChannel. */
export interface SignInChannel {
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  close(): void;
}

/** The sign-in page's answer: the parameters the provider sent it back with. */
export type Answer = Record<string, string>;

/** The features of the sign-in's window. */
export const FEATURES = 'popup,width=520,height=680';
/** How long a sign-in waits for the user, in ms, before it gives up. */
export const SIGN_IN_WAIT_MS = 10 * 60_000;
/** How long a sign-in waits for its answer once the window gets the focus back, in ms, before it gives up. */
export const SIGN_IN_GRACE_MS = 3_000;

/** What waiting for an answer uses of the window. */
export interface Answering<P extends string> {
  /** Opens the channel the sign-in page answers on. */
  channel: (name: string) => SignInChannel;
  timers: Timers;
  /** What tells the window it got the focus back, or lost it, as `focus` and `blur` events. */
  focus?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  /** Each provider's sign-in under way, as what abandons it, which another sign-in to the provider calls. */
  waiting: Map<P, () => void>;
}

/**
 * The sign-in page's answer with `state`, or undefined once the sign-in is abandoned: by another
 * sign-in, after SIGN_IN_WAIT_MS, or SIGN_IN_GRACE_MS after the window gets the focus back. It
 * listens on the channel at once, before it returns.
 */
export function waitForAnswer<P extends string>({ channel: open, timers, focus, waiting }: Answering<P>, drive: P, state: string): Promise<Answer | undefined> {
  return new Promise((resolve) => {
    const channel = open(DRIVE_SIGN_IN_CHANNEL);
    let grace: unknown;
    // The window got the focus back: the sign-in's window closed, or the user came back without
    // signing in, unless they go back to it
    const back = () => {
      timers.clearTimeout(grace);
      grace = timers.setTimeout(abandon, SIGN_IN_GRACE_MS);
    };
    const away = () => timers.clearTimeout(grace);
    const settle = (answer?: Answer) => {
      timers.clearTimeout(timer);
      timers.clearTimeout(grace);
      focus?.removeEventListener('focus', back);
      focus?.removeEventListener('blur', away);
      channel.close();
      if (waiting.get(drive) === abandon) {
        waiting.delete(drive);
      }
      resolve(answer);
    };
    const abandon = () => settle();
    const timer = timers.setTimeout(abandon, SIGN_IN_WAIT_MS);
    waiting.set(drive, abandon);
    focus?.addEventListener('focus', back);
    focus?.addEventListener('blur', away);
    channel.addEventListener('message', ({ data }) => {
      if (typeof data === 'object' && data !== null && (data as Answer).state === state) {
        settle(Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value === 'string')));
      }
    });
  });
}
