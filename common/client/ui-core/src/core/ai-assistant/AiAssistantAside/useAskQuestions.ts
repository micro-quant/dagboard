import { useState } from 'react';
import type { AssistantCredits, ChatThreadJson } from '@microquant/api-core';

import type { CreditsOwner, PlanModel } from '../credits/credits.ts';
import useAiAskQuestion from '../hooks/useAiAskQuestion.ts';
import useAiChatThreadCreator from '../hooks/useAiChatThreadCreator.ts';
import {
  useAssistantPageStore,
  withPage,
} from '../store/useAssistantPageStore.ts';
import { handleAskError, notifyAskFailed } from './ask-failures.ts';
import { useOpenWhatAnswersMade } from './useOpenWhatAnswersMade.ts';

/** What the panel's questions are asked with, as the panel reads it. */
interface AskQuestionsOptions {
  /** The org the questions are asked in, and charged to. */
  org: string;
  /** The conversation shown. */
  thread: ChatThreadJson | undefined;
  /** Whether the next question starts a new conversation. */
  startsThread: boolean;
  setThread: (thread: ChatThreadJson | undefined) => void;
  /** The plan's models, and the one the user picked, if any. */
  models: PlanModel[];
  picked: string | undefined;
  pick: (model: string | undefined) => void;
  /** The managed AI credits the questions are charged to, as last read, if any. */
  credits: AssistantCredits | null | undefined;
  refetchCredits: () => Promise<{ data?: AssistantCredits | null }>;
  setCost: (answer: string, credits: number) => void;
  setRanOutIn: (org: string | undefined) => void;
  owner: CreditsOwner;
  /** Opens the edition's AI setup, when it has one. */
  openSetup?: () => void;
  /** Stops showing a conversion asked from elsewhere, in place of the conversation. */
  clearConversion: () => void;
}

/**
 * Asks the panel's questions: the question being asked, shown until its new conversation is set,
 * and what asking it runs, from starting its conversation to noting what its answer cost.
 * `answered` is the id of the last answer that came.
 */
export function useAskQuestions({
  org,
  thread,
  startsThread,
  setThread,
  models,
  picked,
  pick,
  credits,
  refetchCredits,
  setCost,
  setRanOutIn,
  owner,
  openSetup,
  clearConversion,
}: AskQuestionsOptions) {
  const { mutateAsync: createNewThread } = useAiChatThreadCreator();
  const {
    mutateAsync: askQuestion,
    isPending,
    variables: asking,
  } = useAiAskQuestion();
  const handleMessageOperations = useOpenWhatAnswersMade();
  const [submittedMsg, setSubmittedMsg] = useState<string | undefined>(
    undefined
  );
  // The id of the last answer that came, which the conversation says for screen readers
  const [answered, setAnswered] = useState<string | undefined>(undefined);

  // Asks with the model picked, and notes what the answer cost: the org's credits used from the
  // balance shown as it was asked to just after. Reading the balance again as it's asked could land
  // after a quick answer was charged.
  const ask = (message: string, threadId: string) => {
    const asked = models.some(({ id }) => id === picked) ? picked : undefined;
    const start = credits;
    askQuestion({ message, threadId, org, model: asked })
      .then(async ({ response }) => {
        if (response?.id) setAnswered(response.id);
        const made = response?.operations ?? [];
        if (made.length > 0) handleMessageOperations(made);
        if (!start || !response?.id) return;
        const { data: end } = await refetchCredits();
        // An answer that cost nothing came from the org's own engine
        if (end && end.used > start.used) {
          setCost(response.id, end.used - start.used);
        }
      })
      .catch(
        (error: unknown) =>
          void handleAskError(error, {
            owner,
            clearSubmitted: () => setSubmittedMsg(undefined),
            refetchCredits,
            ranOut: () => setRanOutIn(org),
            pick,
            openSetup,
          })
      );
  };

  // Asked with the page beside the panel as it's asked, which the conversation shows as a caption.
  // Resolves to false when the new conversation it starts can't start, so the input gets the
  // question back to try again.
  const submitQuestion = (question: string) => {
    const message = withPage(question, useAssistantPageStore.getState().page);
    clearConversion();
    if (startsThread) {
      // Shown, as asked, until its conversation is set: then the conversation shows it
      setSubmittedMsg(message);
      return createNewThread(message).then(
        (resp) => {
          setThread(resp!);
          setSubmittedMsg((shown) => (shown === message ? undefined : shown));
          ask(message, resp!.id!);
          return true;
        },
        (error: unknown) => {
          // No longer working on it, unless another question was asked since
          setSubmittedMsg((shown) => (shown === message ? undefined : shown));
          void notifyAskFailed(error, openSetup);
          return false;
        }
      );
    }
    ask(message, thread!.id!);
    return Promise.resolve(true);
  };

  return { submitQuestion, submittedMsg, isPending, asking, answered };
}
