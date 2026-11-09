import type { AssistantCredits } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';

import {
  assistantFailureMessage,
  CREDITS_EXHAUSTED,
  isAiChatRejection,
  isAiKeyRefused,
  MODEL_NOT_IN_PLAN,
  THREAD_TOO_LONG,
} from '../../backend/errors.ts';
import type { CreditsOwner } from '../credits/credits.ts';

/**
 * Why the assistant couldn't answer, as the backend says it for people, such as what the user must
 * do first, a vendor's rate limit or outage, or the tool that failed, else the generic message.
 * A refused AI key also opens the edition's AI setup, when it has one, to change it.
 */
export const notifyAskFailed = async (
  error: unknown,
  openSetup?: () => void
) => {
  const message = await assistantFailureMessage(error);
  notifyError(message ?? t("Couldn't answer. Try again."));
  if (openSetup && (await isAiKeyRefused(error))) openSetup();
};

/** What the panel changes when a question it asked is refused. */
interface AskFailureActions {
  /** Who the managed AI credits belong to, as the messages name them. */
  owner: CreditsOwner;
  /** Stops showing the question as asked. */
  clearSubmitted: () => void;
  /** Reads the credits again. */
  refetchCredits: () => Promise<{ data?: AssistantCredits | null }>;
  /** Shows that the credits ran out, in place of the input. */
  ranOut: () => void;
  /** Picks the model that answers, or none for the plan's first. */
  pick: (model: string | undefined) => void;
  /** Opens the edition's AI setup, when it has one. */
  openSetup?: () => void;
}

/** Tells the user why a question was refused, and changes what the refusal asks for. */
export const handleAskError = async (
  error: unknown,
  {
    owner,
    clearSubmitted,
    refetchCredits,
    ranOut,
    pick,
    openSetup,
  }: AskFailureActions
) => {
  if (await isAiChatRejection(error, THREAD_TOO_LONG)) {
    // The conversation stays shown until the next question starts a new one
    clearSubmitted();
    notifyError(
      t(
        'This conversation is too long to continue. Your next question starts a new one.'
      )
    );
  } else if (await isAiChatRejection(error, CREDITS_EXHAUSTED)) {
    // What's left to do shows in place of the input, until the credits are read as available. A
    // question can be refused while some are left, when they don't cover its most possible cost:
    // the input stays, for a question that costs less or a cheaper model. They're read first, since
    // the panel takes questions again while the credits it has read are available
    const { data } = await refetchCredits();
    if (data?.available)
      notifyError(
        t(
          '{owner, select, user {Your AI credits don’t cover this question. Pick a cheaper model, or get more credits.} other {Your org’s AI credits don’t cover this question. Pick a cheaper model, or get more credits.}}',
          { owner }
        )
      );
    else ranOut();
  } else if (await isAiChatRejection(error, MODEL_NOT_IN_PLAN)) {
    // The plan changed: its first model answers next
    pick(undefined);
    void refetchCredits();
    notifyError(
      t(
        '{owner, select, user {Your plan doesn’t include this AI model. Pick another and ask again.} other {Your org’s plan doesn’t include this AI model. Pick another and ask again.}}',
        { owner }
      )
    );
  } else {
    void notifyAskFailed(error, openSetup);
  }
};
