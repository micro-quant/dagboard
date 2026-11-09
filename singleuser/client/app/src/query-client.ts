// The app's query client: the shell's one, whose queries and mutations run whatever the browser's
// online state. TanStack Query's default network mode pauses every query and mutation that starts
// once the window hears `offline`, until it hears `online`, which suits a server across the
// network. The app's server is the monoserver, in a worker of the page, which needs no network, so
// a pause would hold every page and save while the browser is offline. Calls that do need the
// network, such as a git host's or the account service's, fail with their own errors instead.
import { queryClient } from '@microquant/ui-core/core/utils/queryClient.tsx';
import type { QueryClient } from '@tanstack/react-query';

/** Makes `client`'s queries and mutations run whatever the browser's online state, keeping its other defaults. */
function runOffline(client: QueryClient): QueryClient {
  const { queries, mutations } = client.getDefaultOptions();
  client.setDefaultOptions({ queries: { ...queries, networkMode: 'always' }, mutations: { ...mutations, networkMode: 'always' } });
  return client;
}

/** The app's query client, the shell's one, which runs offline. */
export const appQueryClient = runOffline(queryClient);
