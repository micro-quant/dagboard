// The git hosts the window keeps tokens for: GitHub and GitLab, which the app names, and the git
// servers the user names by their URL, and the api-core error a port rejects with.

import { Code, errorResponse, type GitHost, type RepoHost } from '@microquant/api-core';
import { isGitServer } from '@microquant/contracts/storage';

export const HOSTS: readonly GitHost[] = ['github.com', 'gitlab.com'];
export const HOST_NAMES: Readonly<Record<GitHost, string>> = { 'github.com': 'GitHub', 'gitlab.com': 'GitLab' };

export function checkHost(host: RepoHost): void {
  if (!isHosted(host) && !isGitServer(host)) {
    throw failure(Code.INVALID_ARGUMENT, `The app keeps tokens for GitHub, GitLab or a git server by its URL, not ${JSON.stringify(host)}`);
  }
}

export const isHosted = (host: RepoHost): host is GitHost => (HOSTS as readonly string[]).includes(host);

export const failure = (code: number, message: string) => errorResponse({ code, message, details: [] });
