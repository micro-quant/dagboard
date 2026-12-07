import { t } from '@microquant/model/core/i18n/locale';
import {
  Code,
  errorInfoOfRejection,
  statusOfRejection,
} from '@microquant/api-core';
import {
  AI_KEY_ERROR_DOMAIN,
  AI_KEY_REFUSED,
  AI_TOOLS_FAILED,
} from '@microquant/contracts/assistant';
import {
  EMPTY_REPO,
  GIT_HOSTS_ERROR_DOMAIN,
} from '@microquant/contracts/bundles';
import {
  BROWSER_STORAGE_ERROR_DOMAIN,
  isQuotaExceeded,
  STORAGE_FULL,
} from '@microquant/contracts/storage';

/*
 * What the assistant's failed calls say besides their code: a `google.rpc.ErrorInfo` reason, unique in its domain,
 * that tells the client what to do about the failure. api-core's errorInfoOfRejection reads it.
 */

/** The domain of the assistant's reasons. */
const AI_CHAT_DOMAIN = 'mq.ai_chat';
/** The assistant doesn't know the thread: its messages, resent, start a new one. */
export const THREAD_NOT_FOUND = 'THREAD_NOT_FOUND';
/** The thread, or the history resent to rebuild it, is too long to ask in. */
export const THREAD_TOO_LONG = 'THREAD_TOO_LONG';
/** The org's managed AI credits have run out, so its questions stop until a top-up or the next period. */
export const CREDITS_EXHAUSTED = 'CREDITS_EXHAUSTED';
/** The org's plan doesn't include the model asked for, or includes none. */
export const MODEL_NOT_IN_PLAN = 'MODEL_NOT_IN_PLAN';

/** Whether a call rejected with `reason` in the assistant's domain. */
export async function isAiChatRejection(
  rejection: unknown,
  reason: string
): Promise<boolean> {
  const info = await errorInfoOfRejection(rejection);
  return info?.domain === AI_CHAT_DOMAIN && info.reason === reason;
}

/**
 * The codes whose messages the assistant's backends write for people: what the user must do first,
 * a key or plan that may not use the model, a limit reached, such as a vendor's rate limit, the
 * steps of an answer, or a conversation too large, and an AI that can't be reached. The
 * monoserver's engines write their own, followed by the AI vendor's own message without the user's
 * key, and ai-assistant and faasd-central pass only theirs through, as Internal otherwise.
 */
const MESSAGES_FOR_PEOPLE: ReadonlySet<number> = new Set([
  Code.FAILED_PRECONDITION,
  Code.PERMISSION_DENIED,
  Code.RESOURCE_EXHAUSTED,
  Code.UNAVAILABLE,
]);

/**
 * The backend's message when a call to the assistant failed with one written for people, for the
 * codes above, a refused AI key (AI_KEY_REFUSED) and a tool that stopped the answer
 * (AI_TOOLS_FAILED). Resolves to undefined for any other failure, such as an unexpected INTERNAL,
 * whose message may not be, so the caller says something generic.
 */
export async function assistantFailureMessage(
  rejection: unknown
): Promise<string | undefined> {
  const status = await statusOfRejection(rejection);
  if (!status?.message) return undefined;
  if (MESSAGES_FOR_PEOPLE.has(status.code)) return status.message;
  const info = await errorInfoOfRejection(rejection);
  return info?.domain === AI_KEY_ERROR_DOMAIN &&
    (info.reason === AI_KEY_REFUSED || info.reason === AI_TOOLS_FAILED)
    ? status.message
    : undefined;
}

/** Whether the AI vendor refused the user's own AI key, which the edition's AI setup changes. */
export async function isAiKeyRefused(rejection: unknown): Promise<boolean> {
  const info = await errorInfoOfRejection(rejection);
  return info?.domain === AI_KEY_ERROR_DOMAIN && info.reason === AI_KEY_REFUSED;
}

/**
 * Whether a call failed because the backend doesn't serve its method yet: UNIMPLEMENTED, or the
 * NOT_FOUND that an API gateway without the method's route answers, "Not Found", as grpc-gateway
 * says it. A feature that needs a new method falls back to what it did before.
 */
export async function isUnimplementedRejection(
  rejection: unknown
): Promise<boolean> {
  const status = await statusOfRejection(rejection);
  return (
    status?.code === Code.UNIMPLEMENTED ||
    (status?.code === Code.NOT_FOUND && status.message === 'Not Found')
  );
}

// What each browser's fetch rejects with when a request gets no answer, as offline: Chromium's,
// Firefox's and Safari's
const NO_ANSWER = new Set([
  'Failed to fetch',
  'NetworkError when attempting to fetch resource.',
  'Load failed',
]);

/**
 * `message`, or, where it's a browser's own for a request that got no answer, as offline, one
 * written for people that says so, the same in every browser.
 */
export function readableMessage(message: string): string {
  return NO_ANSWER.has(message.replace(/^TypeError: /, ''))
    ? t(
        "The app couldn't reach the server, as when you're offline. Check your connection, then try again."
      )
    : message;
}

/**
 * Whether a call failed because the browser refused a write for want of storage: the backend's
 * STORAGE_FULL refusal, or the browser's own QuotaExceededError, whose message is often empty.
 */
export async function isStorageFull(rejection: unknown): Promise<boolean> {
  if (isQuotaExceeded(rejection)) return true;
  const info = await errorInfoOfRejection(rejection);
  return (
    info?.domain === BROWSER_STORAGE_ERROR_DOMAIN && info.reason === STORAGE_FULL
  );
}

/** What the app says when the browser has no room left for the site's data, and what frees some. */
export const storageFullMessage = (): string =>
  t(
    'The browser has run out of storage for this site. Free up space on the device, or use a normal window instead of a private one, then try again.'
  );

/**
 * The backend's message for a call that failed, or the error's own message for anything else, such as
 * a file that can't be read. A browser's own message for a request that got no answer reads as
 * one for people (readableMessage), and a refusal whose ErrorInfo the app knows, such as an empty
 * repo's, or a write the browser had no storage for, reads in the app's language.
 */
export async function rejectionMessage(rejection: unknown): Promise<string> {
  if (await isStorageFull(rejection)) return storageFullMessage();
  const status = await statusOfRejection(rejection);
  const info = status && (await errorInfoOfRejection(status));
  const repo = info?.metadata?.repo;
  if (
    info?.domain === GIT_HOSTS_ERROR_DOMAIN &&
    info.reason === EMPTY_REPO &&
    repo !== undefined
  ) {
    return t('The repo {repo} is empty: it has no commit yet.', { repo });
  }
  if (status?.message) return readableMessage(status.message);
  return rejection instanceof Error && rejection.message
    ? readableMessage(rejection.message)
    : t('Something went wrong. Try again.');
}
