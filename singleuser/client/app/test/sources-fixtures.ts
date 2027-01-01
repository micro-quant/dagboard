// The fixtures of the tests of sources from outside, sources.test.tsx and sources.slow.test.tsx, on
// the app's harness: a repo on GitHub, ada/dagboards, whose files are the workspace's repo as Share
// via git writes it, and a fake of GitHub's REST API and raw files that serves it. A test file that
// imports this module gives the page Node's Uint8Array first, in its own vi.hoisted, since fflate
// tells a file's bytes from a folder by instanceof.
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { vi } from 'vitest';
import { closeApp, newWorkspace, openApp } from './app.tsx';

const DAGBOARD = settingsAndLayouts as unknown as DagboardJson;
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
export const ADA = { host: 'github.com', path: 'ada/dagboards' } as const;
export const MAIN = 'c'.repeat(40);
export const TAGGED = 'd'.repeat(40);

/** The workspace's repo, as Share via git writes it, with its one dagboard, prices. */
export async function authorsRepo(ids = ['prices']): Promise<Map<string, Uint8Array>> {
  const { backend } = await openApp('/~');
  for (const id of ids) {
    await backend.dagboardRepository.put({ org: '_root', bucket: '_private', id }, DAGBOARD, { singleValue: { description: 'Prices' } });
  }
  const files = unzipSync(await backend.bundles.exportRepo());
  closeApp();
  newWorkspace();
  return new Map(Object.entries(files).map(([path, bytes]) => [path.slice(path.indexOf('/') + 1), bytes]));
}

/** GitHub, for ada/dagboards, whose main branch and v1 tag hold these files: the URLs the monoserver asks for, in order. */
export function serveGithub(files: Map<string, Uint8Array>): string[] {
  const asked: string[] = [];
  const api = 'https://api.github.com/repos/ada/dagboards';
  const commits: Record<string, string> = { main: MAIN, v1: TAGGED };
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    if (url === api) {
      return json({ default_branch: 'main' });
    }
    if (url.startsWith(`${api}/commits/`)) {
      // A branch or tag, or a commit, as a source pinned to it asks
      const ref = url.slice(`${api}/commits/`.length);
      const commit = commits[ref] ?? (Object.values(commits).includes(ref) ? ref : undefined);
      return commit ? new Response(commit) : new Response('{}', { status: 422 });
    }
    if (url.startsWith(`${api}/git/trees/`)) {
      // Each file with its blob's SHA-1, which the workspace keeps a source's commit by
      return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.length, sha: blobSha(bytes) })) });
    }
    const raw = /^https:\/\/raw\.githubusercontent\.com\/ada\/dagboards\/[0-9a-f]{40}\/(.+)$/.exec(url);
    const bytes = raw ? files.get(decodeURIComponent(raw[1]!)) : undefined;
    return bytes ? new Response(bytes as Uint8Array<ArrayBuffer>) : new Response('404: Not Found', { status: 404 });
  });
  return asked;
}
