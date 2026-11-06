// The Service Worker's side of the messages with the app's windows (protocol.ts): what a window
// asks, which window asks it, and the announcement of a release that became the one navigations
// get.

import { releaseChannel, releaseInfo, type Release, type ReleaseReady, type ReleaseRequest } from '../protocol.ts';

/** What a message asks, or undefined for one that isn't a ReleaseRequest. */
export function requestType(data: unknown): ReleaseRequest['type'] | undefined {
  const type = typeof data === 'object' && data !== null ? (data as Partial<ReleaseRequest>).type : undefined;
  return type === 'mq-release:status' || type === 'mq-release:check' ? type : undefined;
}

/** The id of the client that posted a message, or '' when its source has none. */
export function sourceId(source: unknown): string {
  return typeof source === 'object' && source !== null && typeof (source as { id?: unknown }).id === 'string' ? (source as { id: string }).id : '';
}

/** Posts on the scope's BroadcastChannel that `release` is the one navigations now get. */
export function announce(scope: string, release: Release): void {
  const channel = new BroadcastChannel(releaseChannel(scope));
  channel.postMessage({ type: 'mq-release:ready', release: releaseInfo(release) } satisfies ReleaseReady);
  channel.close();
}
