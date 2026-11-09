// The items the window keeps the git hosts' tokens and settings under, in sessionStorage and
// localStorage.

import type { RepoHost } from '@microquant/api-core';

export const tokenKey = (host: RepoHost) => `microquant.git.${host}.token`;
// Set and removed by clear(), so that the other tabs drop their session's copy, as the AI key's is
export const clearedKey = (host: RepoHost) => `microquant.git.${host}.cleared`;
// Each host's Remember, by host
export const SETTINGS = 'microquant.git.settings';
// The private sources' own tokens, by `<host>/<path>`
export const SOURCES = 'microquant.git.sources';
