import { Code } from "@microquant/api-core";
import { QueryClient } from "@tanstack/react-query";

// The answers that say the same on every try: the request is wrong, or what it names isn't there
// or isn't the user's. A dropped connection, a timeout, the rate limit, ABORTED, UNAVAILABLE and a
// server error may pass on another try.
const REFUSALS: ReadonlySet<number> = new Set([
  Code.INVALID_ARGUMENT,
  Code.NOT_FOUND,
  Code.ALREADY_EXISTS,
  Code.PERMISSION_DENIED,
  Code.FAILED_PRECONDITION,
  Code.OUT_OF_RANGE,
  Code.UNIMPLEMENTED,
  Code.UNAUTHENTICATED,
]);
// With no rpc code, the HTTP statuses of a refusal: every 4xx but a timeout, a conflict and the
// rate limit
const PASSING_HTTP: ReadonlySet<number> = new Set([408, 409, 429]);

/** How many times a read is tried again after it fails, as TanStack Query's default. */
export const READ_RETRIES = 3;

/**
 * Whether `error`, a read's rejection, is a refusal that another try would only repeat: a status
 * whose rpc code says so, as a backend's call rejects with (a Response whose `error` holds the
 * status, or the status or error itself), or else a Response with an HTTP 4xx status.
 */
export function isRefusal(error: unknown): boolean {
  // A DOMException's legacy `code` is no rpc code
  if (
    typeof error !== "object" ||
    error === null ||
    error instanceof DOMException
  ) {
    return false;
  }
  const status =
    error instanceof Response ? (error as { error?: unknown }).error : error;
  const code = (status as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "number") {
    return REFUSALS.has(code);
  }
  return (
    error instanceof Response &&
    error.status >= 400 &&
    error.status < 500 &&
    !PASSING_HTTP.has(error.status)
  );
}

/**
 * Whether a read that failed `failureCount` times is tried again: up to READ_RETRIES times, but
 * never after a refusal, so a page says at once that what it shows isn't there or isn't the user's,
 * rather than after the retries' 7 seconds.
 */
export const retryRead = (failureCount: number, error: unknown): boolean =>
  failureCount < READ_RETRIES && !isRefusal(error);

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 mins
      // this value may need to be updated see https://tanstack.com/query/latest/docs/framework/react/plugins/persistQueryClient#cache-busting
      gcTime: 10 * 60 * 1000, // 10 mins
      refetchOnWindowFocus: false,
      retry: retryRead,
    },
  },
});

// The assistant's conversations stay for the page's life, and only here: when the server forgets a thread, its
// messages are resent from them (useAiAskQuestion). They aren't persisted, so a reload starts a new conversation.
queryClient.setQueryDefaults(["chat-history"], {
  staleTime: Infinity,
  gcTime: Infinity,
});
