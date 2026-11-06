// Where the git hosts' APIs answer, and what their requests are sent with: the fetch, each host's
// API roots, which tests replace with fakes, and a repo's path made safe for a URL.

/** Reads a URL, or sends a request to it, as the global fetch does. */
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;

/** Where each host's API answers. */
export interface HostRoots {
  githubApi: string;
  githubRaw: string;
  gitlabApi: string;
}

/** The hosts' own. */
export const HOST_ROOTS: HostRoots = {
  githubApi: 'https://api.github.com',
  githubRaw: 'https://raw.githubusercontent.com',
  gitlabApi: 'https://gitlab.com/api/v4',
};

export interface GitHostsOptions {
  /** Default: the global fetch. */
  fetch?: Fetch;
  /** Default: HOST_ROOTS. */
  roots?: HostRoots;
}

/** A path's parts, each percent-encoded, joined by `/`. */
export const pathOf = (path: string): string => path.split('/').map(encodeURIComponent).join('/');
