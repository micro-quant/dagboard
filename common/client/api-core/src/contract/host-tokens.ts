// HostTokens' contract, for a backend of the single-user edition: the user's token for
// each git host travels only in the metadata of PushRepo, to a repo on that host, and of
// PublishGitBranch's push, and, for a host the workspace can be kept in a repo on,
// in the body of Storage's RepoToken, which hands it to the monoserver's memory, never in another
// body or call, and clear() stops it. A git server the user names by its URL has a token of
// its own, by its origin, which only RepoToken carries, as it carries a repo's own token, with its
// repo's path. A repo's own token goes in place of the host's in the metadata of a push to that repo.
// backend-http has no HostTokens, so describeBackendContract leaves this suite out. The suite runs
// each test on a new connection, which must start with no token kept.

import { EXPORT_BUNDLE, HOST_TOKEN_METADATA, PUSH_REPO, type HostedRepo, type RepoPush } from '@microquant/contracts/bundles';
import { Code } from '@microquant/contracts/rpc';
import { SOURCES_PUBLISH_GIT_BRANCH } from '@microquant/contracts/sources';
import { STORAGE_REPO_TOKEN } from '@microquant/contracts/storage';
import { describe, expect, it } from 'vitest';
import { statusOfRejection } from '../errors.ts';
import type { GitHost, RepoHost } from '../ports.ts';
import { harness, type Connect } from './gateway.ts';

const GITHUB_TOKEN = 'contract-test-token-for-github-0123456789';
const GITLAB_TOKEN = 'contract-test-token-for-gitlab-0123456789';
const ADA: HostedRepo = { host: 'github.com', path: 'ada/dagboards' };
const TEAM: HostedRepo = { host: 'gitlab.com', path: 'team/finance/dagboards' };
const PUSHED: RepoPush = { kind: 'pushed', branch: 'main', commit: 'a'.repeat(40), changed: 3 };

const rejectionCode = (call: Promise<unknown>): Promise<number | undefined> =>
  call.then(
    () => expect.unreachable('the call should have failed'),
    async (reason: unknown) => (await statusOfRejection(reason))?.code,
  );

export function hostTokensContract(connect: Connect): void {
  describe('HostTokens', () => {
    const setup = harness(connect);

    const connectTokens = () => {
      const { backend, gateway } = setup();
      expect(backend.hostTokens).toBeDefined();
      expect(backend.bundles).toBeDefined();
      gateway
        .answer(PUSH_REPO, () => PUSHED)
        .answer(SOURCES_PUBLISH_GIT_BRANCH, () => ({ branch: 'rates-fx', base: 'a'.repeat(40), commits: ['Change fx.convert'] }))
        .answer(EXPORT_BUNDLE, () => new Uint8Array([0x50, 0x4b, 0x05, 0x06]))
        .answer('mq.object_store.SimpleObjectStore/ListObjects', () => ({ items: [] }));
      return { backend, hostTokens: backend.hostTokens!, bundles: backend.bundles!, gateway };
    };

    it('starts with no token for either host, and Remember on', async () => {
      const { hostTokens } = connectTokens();
      for (const host of ['github.com', 'gitlab.com'] as const) {
        await expect(hostTokens.status(host)).resolves.toEqual({ set: false, remember: true });
      }
    });

    it("set keeps the token for its host alone, and resolves with a status that never holds it", async () => {
      const { hostTokens } = connectTokens();
      const status = await hostTokens.set('github.com', { token: GITHUB_TOKEN });
      expect(status).toEqual({ set: true, remember: true });
      expect(JSON.stringify(status)).not.toContain(GITHUB_TOKEN);
      await expect(hostTokens.status('github.com')).resolves.toEqual(status);
      await expect(hostTokens.status('gitlab.com')).resolves.toEqual({ set: false, remember: true });
    });

    it('set changes only what it names', async () => {
      const { hostTokens } = connectTokens();
      await expect(hostTokens.set('gitlab.com', { remember: false })).resolves.toEqual({ set: false, remember: false });
      await expect(hostTokens.set('gitlab.com', { token: GITLAB_TOKEN })).resolves.toEqual({ set: true, remember: false });
      await expect(hostTokens.set('gitlab.com', { remember: true })).resolves.toEqual({ set: true, remember: true });
      await expect(hostTokens.status('github.com')).resolves.toEqual({ set: false, remember: true });
    });

    it('set rejects an empty token and a host that is neither GitHub nor GitLab with INVALID_ARGUMENT, and keeps what was set', async () => {
      const { hostTokens } = connectTokens();
      await hostTokens.set('github.com', { token: GITHUB_TOKEN });
      await expect(rejectionCode(hostTokens.set('github.com', { token: ' ' }))).resolves.toBe(Code.INVALID_ARGUMENT);
      await expect(rejectionCode(hostTokens.set('example.com' as GitHost, { token: GITHUB_TOKEN }))).resolves.toBe(Code.INVALID_ARGUMENT);
      await expect(hostTokens.status('github.com')).resolves.toEqual({ set: true, remember: true });
    });

    it("each host's token travels only in the metadata of PushRepo, to a repo on that host", async () => {
      const { backend, hostTokens, bundles, gateway } = connectTokens();
      await hostTokens.set('github.com', { token: GITHUB_TOKEN });
      await hostTokens.set('gitlab.com', { token: GITLAB_TOKEN });
      await expect(bundles.pushRepo({ repo: ADA, message: 'Share the workspace' })).resolves.toEqual(PUSHED);
      await bundles.pushRepo({ repo: TEAM, message: 'Share the workspace' });
      await bundles.export();
      await bundles.exportRepo();
      await backend.dagboardRepository.listSummaries('_root');

      expect(gateway.callsTo(PUSH_REPO).map(({ metadata }) => metadata[HOST_TOKEN_METADATA])).toEqual([GITHUB_TOKEN, GITLAB_TOKEN]);
      // RepoToken hands the monoserver the token of a host it keeps workspaces on, each with its host
      const tokenOf = { 'github.com': GITHUB_TOKEN, 'gitlab.com': GITLAB_TOKEN };
      for (const { body } of gateway.callsTo(STORAGE_REPO_TOKEN)) {
        const { host } = body as { host: GitHost };
        expect(body).toEqual({ host, token: tokenOf[host] });
      }
      for (const { method, body, metadata } of gateway.calls) {
        if (method !== STORAGE_REPO_TOKEN) {
          expect(JSON.stringify(body), method).not.toMatch(/contract-test-token/);
        }
        if (method !== PUSH_REPO) {
          expect(JSON.stringify(metadata), method).not.toMatch(/contract-test-token/);
          expect(Object.keys(metadata), method).not.toContain(HOST_TOKEN_METADATA);
        }
      }
    });

    it("a git server's token, by its origin, goes only in the body of RepoToken, with its server, and apart from the hosts'", async () => {
      const { hostTokens, bundles, gateway } = connectTokens();
      const server: RepoHost = 'http://localhost:3000';
      const SERVER_TOKEN = 'contract-test-token-for-a-git-server-0123';
      await expect(hostTokens.set(server, { token: SERVER_TOKEN })).resolves.toEqual({ set: true, remember: true });
      await expect(hostTokens.status('github.com')).resolves.toEqual({ set: false, remember: true });
      await bundles.pushRepo({ repo: ADA, message: 'Share the workspace' });

      const handed = gateway.callsTo(STORAGE_REPO_TOKEN).filter(({ body }) => (body as { host: RepoHost }).host === server);
      if (handed.length > 0) {
        expect(handed.at(-1)!.body).toEqual({ host: server, token: SERVER_TOKEN });
      }
      for (const { method, body, metadata } of gateway.calls) {
        if (method !== STORAGE_REPO_TOKEN) {
          expect(JSON.stringify(body), method).not.toContain(SERVER_TOKEN);
        }
        expect(JSON.stringify(metadata), method).not.toContain(SERVER_TOKEN);
      }
      await hostTokens.clear(server);
      await expect(hostTokens.status(server)).resolves.toEqual({ set: false, remember: true });
    });

    it("a private source's own token goes only in the body of RepoToken, with its repo's path, and leaves the host's for the pushes", async () => {
      const { hostTokens, bundles, gateway } = connectTokens();
      if (hostTokens.setSource === undefined) return;
      const READS = 'contract-test-token-that-reads-a-source-0';
      await hostTokens.set('github.com', { token: GITHUB_TOKEN });
      await hostTokens.setSource({ host: 'github.com', path: 'acme/secret' }, READS);
      await expect(hostTokens.status('github.com')).resolves.toEqual({ set: true, remember: true });
      await bundles.pushRepo({ repo: ADA, message: 'Share the workspace' });
      expect(gateway.callsTo(PUSH_REPO).map(({ metadata }) => metadata[HOST_TOKEN_METADATA])).toEqual([GITHUB_TOKEN]);

      const handed = gateway.callsTo(STORAGE_REPO_TOKEN).map(({ body }) => body);
      expect(handed).toContainEqual({ host: 'github.com', path: 'acme/secret', token: READS });
      expect(handed.at(-1)).toEqual({ host: 'github.com', path: 'acme/secret', token: READS });
      for (const { method, body, metadata } of gateway.calls) {
        if (method !== STORAGE_REPO_TOKEN) {
          expect(JSON.stringify(body), method).not.toContain(READS);
        }
        expect(JSON.stringify(metadata), method).not.toContain(READS);
      }
      await hostTokens.setSource({ host: 'github.com', path: 'acme/secret' }, undefined);
      // The hand reaches the gateway after setSource resolves
      await expect.poll(() => gateway.callsTo(STORAGE_REPO_TOKEN).at(-1)?.body).toEqual({ host: 'github.com', path: 'acme/secret' });
    });

    it("a repo's own token goes in the body of RepoToken, with its path, and in the metadata of a push to that repo alone, and its clear falls back to the host's", async () => {
      const { hostTokens, bundles, backend, gateway } = connectTokens();
      if (hostTokens.setRepo === undefined || hostTokens.repoStatus === undefined || hostTokens.clearRepo === undefined) return;
      const OWN = 'contract-test-token-of-one-repo-0123456789';
      await hostTokens.set('github.com', { token: GITHUB_TOKEN });
      await expect(hostTokens.repoStatus(ADA)).resolves.toEqual({ set: false, remember: true });
      const status = await hostTokens.setRepo(ADA, { token: OWN });
      expect(status).toEqual({ set: true, remember: true });
      await expect(hostTokens.status('github.com')).resolves.toEqual({ set: true, remember: true });
      await expect(rejectionCode(hostTokens.setRepo(ADA, { token: ' ' }))).resolves.toBe(Code.INVALID_ARGUMENT);

      await bundles.pushRepo({ repo: ADA, message: 'Share the workspace' });
      await bundles.pushRepo({ repo: { host: 'github.com', path: 'ada/other' }, message: 'Share the workspace' });
      await backend.workspaceSources!.publishGitBranch({ brick: `github.com/acme/rates@${'b'.repeat(40)}/fx.convert`, to: ADA });
      expect(gateway.callsTo(PUSH_REPO).map(({ metadata }) => metadata[HOST_TOKEN_METADATA])).toEqual([OWN, GITHUB_TOKEN]);
      expect(gateway.callsTo(SOURCES_PUBLISH_GIT_BRANCH).map(({ metadata }) => metadata[HOST_TOKEN_METADATA])).toEqual([OWN]);
      expect(gateway.callsTo(STORAGE_REPO_TOKEN).map(({ body }) => body)).toContainEqual({ host: 'github.com', path: ADA.path, token: OWN });
      for (const { method, body, metadata } of gateway.calls) {
        if (method !== STORAGE_REPO_TOKEN) {
          expect(JSON.stringify(body), method).not.toContain(OWN);
        }
        if (method !== PUSH_REPO && method !== SOURCES_PUBLISH_GIT_BRANCH) {
          expect(JSON.stringify(metadata), method).not.toContain(OWN);
        }
      }

      await hostTokens.clearRepo(ADA);
      await expect(hostTokens.repoStatus(ADA)).resolves.toEqual({ set: false, remember: true });
      await bundles.pushRepo({ repo: ADA, message: 'Share the workspace' });
      expect(gateway.callsTo(PUSH_REPO).at(-1)!.metadata[HOST_TOKEN_METADATA]).toBe(GITHUB_TOKEN);
      await expect.poll(() => gateway.callsTo(STORAGE_REPO_TOKEN).at(-1)?.body).toEqual({ host: 'github.com', path: ADA.path });
    });

    it("PublishGitBranch carries the token of the host it pushes to, and its dry run none", async () => {
      const { backend, hostTokens, gateway } = connectTokens();
      expect(backend.workspaceSources).toBeDefined();
      await hostTokens.set('github.com', { token: GITHUB_TOKEN });
      await hostTokens.set('gitlab.com', { token: GITLAB_TOKEN });
      const brick = `github.com/acme/rates@${'b'.repeat(40)}/fx.convert`;
      await backend.workspaceSources!.publishGitBranch({ brick, to: ADA, dryRun: true });
      await backend.workspaceSources!.publishGitBranch({ brick, to: ADA });
      const calls = gateway.callsTo(SOURCES_PUBLISH_GIT_BRANCH);
      expect(calls.map(({ metadata }) => metadata[HOST_TOKEN_METADATA])).toEqual([undefined, GITHUB_TOKEN]);
      expect(JSON.stringify(calls.map(({ body }) => body))).not.toMatch(/contract-test-token/);
    });

    it("without a token for the repo's host, PushRepo carries none", async () => {
      const { hostTokens, bundles, gateway } = connectTokens();
      await hostTokens.set('gitlab.com', { token: GITLAB_TOKEN });
      await bundles.pushRepo({ repo: ADA, message: 'Share the workspace' });
      expect(Object.keys(gateway.callsTo(PUSH_REPO)[0]!.metadata)).not.toContain(HOST_TOKEN_METADATA);
    });

    it("clear() stops the host's token, and keeps its Remember and the other host's token", async () => {
      const { hostTokens, bundles, gateway } = connectTokens();
      await hostTokens.set('github.com', { token: GITHUB_TOKEN, remember: false });
      await hostTokens.set('gitlab.com', { token: GITLAB_TOKEN });
      await hostTokens.clear('github.com');
      await expect(hostTokens.status('github.com')).resolves.toEqual({ set: false, remember: false });
      await expect(hostTokens.status('gitlab.com')).resolves.toEqual({ set: true, remember: true });
      await bundles.pushRepo({ repo: ADA, message: 'Share the workspace' });
      await bundles.pushRepo({ repo: TEAM, message: 'Share the workspace' });
      expect(gateway.callsTo(PUSH_REPO).map(({ metadata }) => metadata[HOST_TOKEN_METADATA])).toEqual([undefined, GITLAB_TOKEN]);
      // The monoserver's copy goes too, where it held one
      const handed = gateway.callsTo(STORAGE_REPO_TOKEN);
      if (handed.length > 0) {
        expect(handed.at(-1)!.body).toEqual({ host: 'github.com' });
      }
    });
  });
}
