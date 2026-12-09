// What the build tells the app about dagboard.ai's hosted relay, which lets AI apps on the
// internet, such as Claude on the web and on the phone, use the workspace in the user's tab
// (src/local-ai/): its origin, from the environment's APP_RELAY. Unset, it's relay.dagboard.ai
// (HOSTED_RELAY), and `off` builds an app with no hosted relay. The page's CSP names the hosted
// relay always, as it names the local relay's port (vite/headers.ts), so the only other origin a
// build may name is the local relay's, http://127.0.0.1:8787, for a relay run on this machine in
// tests and development.
import { DEFAULT_RELAY_PORT, HOSTED_RELAY, hostedRelayUrl } from '@microquant/contracts/mcp-relay';

/** The one local origin a build may name: the local relay's, whose port the page's CSP names. */
export const LOCAL_RELAY_ORIGIN = `http://127.0.0.1:${DEFAULT_RELAY_PORT}`;

/** The hosted relay's origin in `env`'s APP_RELAY, or null for `off`. It throws on any other origin. */
export function relayOrigin(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const text = env.APP_RELAY?.trim() || HOSTED_RELAY;
  if (text === 'off') {
    return null;
  }
  let origin: string;
  try {
    origin = new URL(text).origin;
  } catch {
    throw new Error(`APP_RELAY isn't a URL: ${text}`);
  }
  if (origin !== HOSTED_RELAY && origin !== LOCAL_RELAY_ORIGIN) {
    throw new Error(`APP_RELAY must be ${HOSTED_RELAY}, the hosted relay the page's CSP names, ${LOCAL_RELAY_ORIGIN} for one on this machine, or off: ${text}`);
  }
  return origin;
}

/** The page's connect-src source for the hosted relay: its WebSocket's origin. */
export const HOSTED_RELAY_SOURCE = new URL(hostedRelayUrl(HOSTED_RELAY)).origin;
