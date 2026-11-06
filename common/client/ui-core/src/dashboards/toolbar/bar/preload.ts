import { preloadGraph } from '../../graph/LazyDashboardGraph.tsx';

/**
 * Downloads the graph's code, as the pointer or the focus reaches Edit and Graph, so they have
 * nothing left to download.
 */
export const preload = () => void preloadGraph().catch(() => {});
