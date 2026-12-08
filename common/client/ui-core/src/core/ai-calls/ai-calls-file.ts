// The log of AI calls as a file to share: JSON with each call's tokens, cost and error, and, for
// a conversion, its steps with what it had spent by each, and why it stopped if it did.
// It holds no key and no conversation's text, since the backend keeps neither.
import type { AiCall } from '@microquant/api-core';

/** What a run adds to the file: its steps, each with its error if any, and why it stopped if it did. */
export interface AiRunReport {
  what: string;
  steps: {
    agent?: string;
    operation: string;
    target?: string;
    error?: string;
    /** What the run had spent by this step, in US dollars, where its calls are priced. */
    spent?: number;
  }[];
  error?: string;
}

/** The calls' total cost, where they have one, and their tokens. */
export function totalOf(calls: readonly AiCall[]): {
  cost: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
} {
  const total = { cost: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  for (const { cost, tokens } of calls) {
    total.cost += cost ?? 0;
    total.input += tokens?.input ?? 0;
    total.cacheRead += tokens?.cacheRead ?? 0;
    total.cacheWrite += tokens?.cacheWrite ?? 0;
    total.output += tokens?.output ?? 0;
  }
  return total;
}

/** The file's text: when it was saved, the calls' total, the run, if any, and the calls. */
export function aiCallsJson(
  calls: readonly AiCall[],
  now: Date,
  run?: AiRunReport
): string {
  return `${JSON.stringify(
    {
      savedAt: now.toISOString(),
      total: totalOf(calls),
      ...(run !== undefined && { run }),
      calls,
    },
    null,
    2
  )}\n`;
}

/** The file's name: `dagboard-ai-calls-<yyyy-mm-dd-hhmm>.json`, on the local time. */
export function aiCallsFileName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `dagboard-ai-calls-${day}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
}

// How long the file's URL outlives the click, as Firefox may still read it after
const REVOKE_AFTER = 40_000;

/** Saves the text to the user's downloads, as `fileName`. */
export function downloadText(text: string, fileName: string): void {
  const url = URL.createObjectURL(
    new Blob([text], { type: 'application/json' })
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER);
  }
}
