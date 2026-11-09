// The repos on git hosts the workspace can be kept in: each host's API, a branch as a
// folder the folder's sync reads and commits to, on GitHub and GitLab, the tokens the window gives, and each commit's message.

export { GITHUB_API } from './api.ts';
export { GITLAB_API } from './gitlab.ts';
export { RepoFolder } from './folder.ts';
export { commitMessage } from './message.ts';
export { Repos, type ReposOptions } from './repos.ts';
