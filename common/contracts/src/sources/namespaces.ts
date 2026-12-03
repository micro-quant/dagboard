// A source's namespace: a local name, unique in the workspace, or a published source's canonical URI.

import { hostedRepo, type HostedRepo } from '../bundles.ts';
import { BROWSER_NAMESPACE } from './source.ts';

/** The most characters a local name has. */
export const MAX_LOCAL_NAME = 64;

const LOCAL_NAME = /^[a-z0-9][a-z0-9-]*$/u;

/** Whether `name` can be a local source's name: lower-case letters, digits and `-`, starting with a letter or a digit. */
export const isLocalName = (name: string): boolean => name.length <= MAX_LOCAL_NAME && LOCAL_NAME.test(name);

/**
 * The first parts of the single-user app's own pages' paths, which a local source's can't be, since
 * its pages are `/<name>/dagboards/<id>` and `/<name>/bricks/<module.path>`. The release's folders
 * are too: its host answers a path under `assets/`, `pyodide/` or `site/` itself, with a 404 for a
 * file that isn't there rather than the app's page, and one under `mcp-app/` with the headers of the
 * files an AI client's frame loads, so a source's page there wouldn't reload.
 */
const PAGE_NAMES = new Set([
  'about', 'bricks', 'dagboards', 'dashboards', 'docs', 'functions', 'legal', 'licences', 'microquant', 'new', 'open', 'press', 'preview', 'pro',
  'samples', 'shortcuts',
  'assets', 'mcp-app', 'pyodide', 'site',
]);

/**
 * Why `name` can't be a new local name, or undefined when it can: one that isn't a name
 * (isLocalName), the browser's, an app library's, whose bricks a file names `<library>/…`, one
 * that the app's pages' paths start with, or one that another source has.
 * @param taken the namespaces the workspace's sources have
 * @param libraries the app's built-in libraries, such as `brickutils`
 */
export function localNameProblem(name: string, taken: Iterable<string>, libraries: Iterable<string>): string | undefined {
  if (!isLocalName(name)) {
    return `${JSON.stringify(name)} isn't a source's name: names have lower-case letters, digits and -, start with a letter or a digit, and have ${MAX_LOCAL_NAME} characters at most`;
  }
  if (name === BROWSER_NAMESPACE) {
    return `${name} is the browser workspace's name`;
  }
  if ([...libraries].includes(name)) {
    return `${name} is one of the app's libraries`;
  }
  if (PAGE_NAMES.has(name)) {
    return `${name} names one of the app's pages`;
  }
  if ([...taken].includes(name)) {
    return `another source is called ${name}`;
  }
  return undefined;
}

/**
 * A local name for a source whose library is `library`, as its `[tool.bricks]` names it: the
 * library's name in lower case, with `-` for what a name can't have, and `-2`, `-3`… after it when
 * it's taken (localNameProblem). `source` when nothing of the library's name is left.
 */
export function localNameFor(library: string, taken: Iterable<string>, libraries: Iterable<string>): string {
  const base = library.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, MAX_LOCAL_NAME - 4).replace(/-+$/u, '') || 'source';
  const used = [...taken];
  const reserved = [...libraries];
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (localNameProblem(name, used, reserved) === undefined) return name;
  }
}

/** A published source's namespace: the canonical URI of a public repo on GitHub or GitLab, `<host>/<path>`, in lower case, as both hosts read paths. */
export const publishedNamespace = (repo: HostedRepo): string => `${repo.host}/${repo.path.toLowerCase()}`;

/** Whether `namespace` is a published source's: a GitHub or GitLab repo's canonical URI, as publishedNamespace writes it. */
export function isPublishedNamespace(namespace: string): boolean {
  const repo = hostedRepo(`https://${namespace}`);
  return repo !== undefined && publishedNamespace(repo) === namespace;
}
