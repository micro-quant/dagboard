// What the toolbar's Share dialog offers, from where the dagboard lives, as the backend's
// storage says: the link that opens it there, pinned to a commit in a git repo, and the
// git commands that commit and push it first.
import type { DagboardShare, WorkspaceDriveId } from '@microquant/api-core';
import {
  hostedRepo,
  linkProvider,
  openLink,
  type HostedRepo,
} from '@microquant/contracts/bundles';

export type GitShare = Extract<DagboardShare, { where: 'git' }>;

/** The link that opens the dagboard in the repo at `ref`, a commit or a branch. */
export const gitLink = (repo: HostedRepo, dagboard: string, ref: string) =>
  openLink({ source: { kind: 'git', repo, ref }, dagboard });

/** The link that opens the dagboard in the folder, by the name or path its people know it by. */
export const folderLink = (folder: string, dagboard: string) =>
  openLink({ source: { kind: 'folder', folder }, dagboard });

/** The link that opens the dagboard in the folder in a cloud drive, by the drive's id for it: none in the subscriber's account, which no one else opens. */
export const driveLink = (
  drive: Exclude<WorkspaceDriveId, 'dagboard'>,
  folder: string,
  dagboard: string
) =>
  openLink({
    source: { kind: 'drive', provider: linkProvider(drive), item: folder },
    dagboard,
  });

/** The repo on GitHub or GitLab that the branch pushes to, or undefined for none, or one elsewhere. */
export const remoteRepo = (share: GitShare): HostedRepo | undefined =>
  share.remote === undefined ? undefined : hostedRepo(share.remote);

/** Whether HEAD's commit holds the dagboard as the folder has it, and the remote has that commit. */
export const isPushed = (share: GitShare): boolean =>
  share.head !== undefined &&
  share.headPushed &&
  share.uncommitted.length === 0;

/**
 * The commands that commit the folder's changes, when it has some, and push them, setting the
 * branch's upstream, on the remote named origin, while the config names none, as after a first
 * push or one without `-u`, where a bare `git push` fails.
 */
export function pushCommands(share: GitShare, dagboard: string): string {
  const lines: string[] = [];
  if (share.head === undefined || share.uncommitted.length > 0) {
    lines.push('git add .', `git commit -m ${quoted(`Update ${dagboard}`)}`);
  }
  lines.push(
    share.upstream
      ? 'git push'
      : `git push -u origin ${word(share.branch ?? 'main')}`
  );
  return lines.join('\n');
}

// A shell's double-quoted string of `text`. A `!` is quoted on its own, outside the double quotes,
// since bash and zsh read one inside them as history expansion when they're interactive, as a
// terminal the commands are pasted into is.
const quoted = (text: string) =>
  `"${text.replace(/["$`\\]/g, '\\$&').replaceAll('!', `"'!'"`)}"`;

// A branch's name as a shell word: as it is when it holds only letters, digits and `. _ - /`, and
// quoted otherwise, since git's names may hold `&`, `;`, `$` or `(`
const word = (text: string) =>
  /^[\w./-]+$/.test(text) ? text : quoted(text);

/** A commit's id as git shows it short. */
export const shortCommit = (id: string) => id.slice(0, 7);
