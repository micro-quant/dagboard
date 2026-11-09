// The calls the panel keeps: the oldest that are over go, past KEPT_CALLS of them.
import { textOf, type CallToolResult } from '../bridge.ts';
import type { CallEntry, CallStep } from './types.ts';

/**
 * The most calls the panel keeps that are over. A tab that an AI app uses for a long session gets
 * a call each time, so the oldest ones that are over go, with their outputs, and the panel stays
 * on the screen; the shown call, and a call that runs or waits for the user, always stay.
 */
export const KEPT_CALLS = 20;

const over = ({ shown, state: { step } }: CallEntry) => !shown && step !== 'waiting' && step !== 'confirm' && step !== 'pick' && step !== 'running';

// `entries` without the oldest calls that are over, past KEPT_CALLS of them
export function trimmed(entries: CallEntry[]): CallEntry[] {
  let extra = entries.filter(over).length - KEPT_CALLS;
  if (extra <= 0) {
    return entries;
  }
  return entries.filter((entry) => {
    if (extra > 0 && over(entry)) {
      extra -= 1;
      return false;
    }
    return true;
  });
}

// A call that went to the user's tab, with the tab's answer when it's an error
export const inTab = (answer: CallToolResult): CallStep => (answer.isError ? { step: 'ran-in-tab', answer: textOf(answer) } : { step: 'ran-in-tab' });
