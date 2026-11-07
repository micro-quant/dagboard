// A public GitHub repo's URL, which a conversion takes in place of the code on a backend that reads
// repos: why a conversion wouldn't take one, the URL as the user reads it, and what the review says
// the conversion read of the repo.
import type { CodeImportSource } from '@microquant/api-core';
import { repoUrlOf } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

/** Why a conversion wouldn't take a repo's URL, if it wouldn't: one of GitHub's repos, or of its folders. */
export function problemOfRepo(url: string): string | undefined {
  const named = repoUrlOf(url);
  if (!named) {
    return t(
      "{url} isn't a GitHub repo's URL, such as {repo}, or a folder's, {folder}.",
      {
        url: url.trim(),
        repo: 'https://github.com/<owner>/<repo>',
        folder: '…/tree/<branch>/<folder>',
      }
    );
  }
  const { host, path } = named.repo;
  return host === 'github.com'
    ? undefined
    : t('Only repos on GitHub convert, not {repo}.', { repo: `${host}/${path}` });
}

/** Whether text is the URL of a GitHub repo, or of a folder of one, which a conversion takes. */
export const isRepoUrl = (text: string) =>
  text.trim() !== '' && problemOfRepo(text) === undefined;

/** A repo's URL as the user reads it, such as `github.com/ada/sales/tree/main/report`. */
export function repoLabel(url: string): string {
  const named = repoUrlOf(url);
  if (!named) return url.trim();
  const { repo, tree } = named;
  return `${repo.host}/${repo.path}${tree === undefined ? '' : `/tree/${tree}`}`;
}

/** What the review says the conversion read of a repo: the folder, the repo, the ref and the commit. */
export function sourceLine({
  repo,
  ref,
  commit,
  folder,
}: CodeImportSource): string {
  const values = { repo, folder: folder ?? '', ref, commit: commit.slice(0, 7) };
  if (ref === commit) {
    return folder === undefined
      ? t('Converted from {repo} at commit {commit}.', values)
      : t('Converted from the folder {folder} of {repo} at commit {commit}.', values);
  }
  return folder === undefined
    ? t('Converted from {repo} at {ref}, commit {commit}.', values)
    : t('Converted from the folder {folder} of {repo} at {ref}, commit {commit}.', values);
}

/** The page of the repo's tree at the commit the conversion read. */
export const sourceUrl = ({ repo, commit, folder }: CodeImportSource) =>
  `https://${repo}/tree/${commit}${folder === undefined ? '' : `/${folder.split('/').map(encodeURIComponent).join('/')}`}`;
