// The dagboards compute_dag computed, each kept by its draft, a short reference derived from its
// content, so that save_dagboard can save one by its draft and the model needn't write it out again.
// The draft is the first hex digits of the SHA-256 of the filled dagboard's protobuf JSON, with
// each object's fields in order, so the same dagboard always gets the same draft, whichever AI
// client or chat computed it, and a draft can only name the dagboard it was made from. They're kept
// in memory, shared by the server's chats, conversions and AI clients, and only the latest
// MAX_DRAFTS: a draft from before the server started, or too old to be kept, names nothing, and
// save_dagboard then asks for the dagboard itself.

import { toJson } from '@bufbuild/protobuf';
import { DagboardSchema, type Dagboard } from '@microquant/contracts/shared/dagboard';

/** How many computed dagboards are kept, the latest computed or saved. */
export const MAX_DRAFTS = 16;

// A draft's hex digits: 48 bits, so two of the MAX_DRAFTS kept never share one in practice
const DRAFT_DIGITS = 12;

// By draft, the oldest first
const kept = new Map<string, Dagboard>();

/** Keeps `dagboard`, filled and computed, in place of the oldest when MAX_DRAFTS are kept, and gives its draft. */
export async function keepDraft(dagboard: Dagboard): Promise<string> {
  const draft = await draftOf(dagboard);
  // The latest computed with this content, at the newest end
  kept.delete(draft);
  kept.set(draft, dagboard);
  for (const oldest of kept.keys()) {
    if (kept.size <= MAX_DRAFTS) break;
    kept.delete(oldest);
  }
  return draft;
}

/** The dagboard computed with `draft`, or undefined when none kept has it. */
export function keptDraft(draft: string): Dagboard | undefined {
  const key = draft.trim().toLowerCase();
  const dagboard = kept.get(key);
  if (dagboard !== undefined) {
    // Used again, so it's the last to go
    kept.delete(key);
    kept.set(key, dagboard);
  }
  return dagboard;
}

/** The draft of `dagboard`: the same for the same content, however its JSON was ordered. */
export async function draftOf(dagboard: Dagboard): Promise<string> {
  const bytes = new TextEncoder().encode(canonical(toJson(DagboardSchema, dagboard)));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, DRAFT_DIGITS);
}

// JSON with each object's fields in order
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, it: unknown) =>
    it !== null && typeof it === 'object' && !Array.isArray(it) ? Object.fromEntries(Object.entries(it).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : it,
  );
