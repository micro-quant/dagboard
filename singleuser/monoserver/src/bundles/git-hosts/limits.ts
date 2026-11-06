// The hosts' limits of requests: when an answer says the host takes no more for now, and what to
// tell the user, from whose requests, and how long to wait.

/**
 * What to tell the user when the host limits the requests it takes from `from`, or undefined when
 * `response` isn't such a limit. GitHub answers 403 once the hour's requests are used up, with
 * X-RateLimit-Remaining 0, and GitLab 429. GitHub's secondary limits, such as 80 writes a minute,
 * which a push of many files reaches, answer 403 or 429 with requests left in the hour, and a
 * Retry-After or a message that names them: the user waits, as the token is fine.
 */
export async function rateLimited(host: string, from: string, response: Response): Promise<string | undefined> {
  if (response.status !== 403 && response.status !== 429) {
    return undefined;
  }
  const remaining = response.headers.get('X-RateLimit-Remaining') ?? response.headers.get('RateLimit-Remaining');
  const retryAfter = response.headers.get('Retry-After');
  if (remaining !== '0' && (retryAfter !== null || await saysSecondaryLimit(response))) {
    return `${host} takes only so many requests at once, and has had more than that from ${from}. Try again in ${waitOf(retryAfter)}.`;
  }
  if (response.status === 429 || remaining === '0') {
    const reset = Number(response.headers.get('X-RateLimit-Reset') ?? response.headers.get('RateLimit-Reset'));
    const when = Number.isFinite(reset) && reset > 0 ? ` It allows more at ${new Date(reset * 1000).toLocaleTimeString()}.` : '';
    return `${host} has had all the requests it takes from ${from} for now.${when}`;
  }
  return undefined;
}

// Whether a 403's message names a secondary rate limit, which GitHub's does, as "You have exceeded a secondary rate limit"
async function saysSecondaryLimit(response: Response): Promise<boolean> {
  try {
    return /secondary rate limit/i.test(await response.clone().text());
  } catch {
    return false;
  }
}

/** How long Retry-After, in seconds or as a date, says to wait, rounded up to minutes; GitHub says a minute without one. */
export function waitOf(retryAfter: string | null): string {
  const seconds = retryAfter === null ? NaN
    : /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) : (Date.parse(retryAfter) - Date.now()) / 1000;
  const minutes = Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds / 60)) : 1;
  return minutes === 1 ? 'a minute' : `${minutes} minutes`;
}
