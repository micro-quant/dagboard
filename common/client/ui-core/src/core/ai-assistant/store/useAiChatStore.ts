import type { ChatThreadJson } from '@microquant/api-core';
import { create } from 'zustand';

interface AiChatStoreState {
  thread: ChatThreadJson | undefined;
  /**
   * The org the conversation is in, where the panel set it: the panel shows and continues it only
   * there, so after switching org one org's conversation isn't shown in another, or sent to its AI.
   */
  org: string | undefined;
  /** The thread is too long to ask in, so the next question starts a new one. */
  threadTooLong: boolean;
  /** A question for the panel to ask in a new thread, such as "Explain this dagboard"'s, until it's asked. */
  pendingQuestion: string | undefined;
  /** What the panel says under the pending question while the assistant isn't ready, if anything. */
  pendingNote: string | undefined;
  /** Sets the conversation, in `org` where given, or in the org of the one before. */
  setThread: (thread: ChatThreadJson | undefined, org?: string) => void;
  setThreadTooLong: () => void;
  askInNewThread: (question: string, note?: string) => void;
  clearPendingQuestion: () => void;
}

const useAiChatStore = create<AiChatStoreState>((set) => ({
  thread: undefined,
  org: undefined,
  threadTooLong: false,
  pendingQuestion: undefined,
  pendingNote: undefined,
  setThread: (thread, org) =>
    set(() => ({
      thread,
      threadTooLong: false,
      ...(org !== undefined && { org }),
    })),
  setThreadTooLong: () => set(() => ({ threadTooLong: true })),
  askInNewThread: (pendingQuestion, pendingNote) =>
    set(() => ({
      thread: undefined,
      threadTooLong: false,
      pendingQuestion,
      pendingNote,
    })),
  clearPendingQuestion: () =>
    set(() => ({ pendingQuestion: undefined, pendingNote: undefined })),
}));

export default useAiChatStore;
