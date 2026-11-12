// The default sources as the Node harness serves them (pyodide-monoserver.ts): brickutils' and the
// samples' repos, at the release tags the app's default-sources.json names, on a fake GitHub
// (fake-github.ts) that serves the default library's release (@microquant/pyodide-host/library) as
// those repos lay it out, with each Python library's description, as the libraries' release scripts
// commit it. So the tests and the samples' recording get the app's libraries as the app does, from
// the default sources' repos, without the network.

import type { DefaultSourcePin } from '@microquant/contracts/sources';
import { defaultSourceRepos, descriptionPath, readPins, releasedRLibraries } from '@microquant/pyodide-host/library';
import { libraryFile } from '@microquant/r-bridge/library';
import type { LibraryFile } from '../registry/library.ts';
import type { Fetch, GitHostsOptions, HostRoots } from '../bundles/git-hosts.ts';
import { commitOf, fakeGitHub, GITHUB_ROOTS, type FakeRepo } from './fake-github.ts';

/** The default sources, as default-sources.json names them, and the fake GitHub that serves their repos. */
export interface DefaultRepos {
  pins: DefaultSourcePin[];
  /** The repos' files at their tags, by `owner/name`, as the fake serves them. */
  repos: Record<string, FakeRepo>;
  /** The files the app lists their libraries' bricks from: each Python library's description, which its repo keeps, and each R library's, read from its bricks' roxygen tags. */
  libraries: LibraryFile[];
}

let read: DefaultRepos | undefined;

/** The default sources and their repos, read once in a process: describing the libraries the first time takes a while. */
export function defaultRepos(): DefaultRepos {
  if (read === undefined) {
    const pins = readPins().map(({ name, title, repo, ref, libraries }) => ({ name, title, repo, ref, libraries: [...libraries] }));
    const files = defaultSourceRepos();
    const repos: Record<string, FakeRepo> = {};
    for (const pin of pins) {
      const [host, ...path] = pin.repo.split('/');
      if (host !== 'github.com') {
        throw new Error(`The default source ${pin.name} is at ${pin.repo}, which the fake GitHub doesn't serve`);
      }
      const commit = commitOf(`${pin.repo}@${pin.ref}`);
      repos[path.join('/')] = { commits: { [commit]: { files: files.get(pin.name)! } }, tags: { [pin.ref]: commit } };
    }
    const decoder = new TextDecoder();
    const python = pins.flatMap((pin) => pin.libraries.flatMap((name) => {
      const description = files.get(pin.name)?.get(descriptionPath(name));
      return description === undefined ? [] : [JSON.parse(decoder.decode(description)) as LibraryFile];
    }));
    const r = releasedRLibraries().filter(({ name }) => pins.some(({ libraries }) => libraries.includes(name))).map((library) => libraryFile(library) as unknown as LibraryFile);
    read = { pins, repos, libraries: [...python, ...r] };
  }
  return read;
}

/**
 * The git hosts' options that serve the default sources' repos at `roots`, and pass every other
 * request to `git`'s fetch, as a test's own git host answers it: a 404 where it gives none.
 */
export function withDefaultRepos(git?: GitHostsOptions): GitHostsOptions {
  const roots: HostRoots = git?.roots ?? GITHUB_ROOTS;
  const { repos } = defaultRepos();
  const served = fakeGitHub(repos, roots);
  const names = Object.keys(repos).map((name) => `/${name.toLowerCase()}`);
  const own: Fetch | undefined = git?.fetch;
  const fetch: Fetch = async (url, init) => {
    const lower = url.toLowerCase();
    const ours = names.some((name) => lower.includes(`${name}/`) || lower.endsWith(name));
    return ours || own === undefined ? served.fetch(url, init) : own(url, init);
  };
  return { ...git, fetch, roots };
}
