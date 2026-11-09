// The sources (sources.ts): the git libraries' commits the workspace keeps because dagboards pin
// them, kept as a git source's brick is pinned, and dropped once no dagboard pins them, and the
// commit of each library the workspace runs, which a brick added from its source takes.

import { gitReferenceText } from '@microquant/contracts/dgb';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { sourceOfBrick } from '@microquant/contracts/sources';
import { FUNCTION_INFO } from '../../registry/function-info.ts';
import type { SourceRecord } from '../driver.ts';
import { pinsOf } from '../dagboard-bricks.ts';
import { pinnedKey, readPinOf, readPins, savePin, versionTag, type Pin } from '../pinned.ts';
import { DAGBOARD, type SourcesContext } from './context.ts';

/** How long a commit kept for a dagboard is kept whether or not a dagboard pins it, since a save that pins it may be on its way. */
const KEEP_NEW = 60 * 60 * 1000;

/** The pins of the git libraries' commits, for Sources. */
export class SourcePins {
  private readonly ctx: SourcesContext;

  constructor(ctx: SourcesContext) {
    this.ctx = ctx;
  }

  async pinnedReference(functionId: string): Promise<string | undefined> {
    const records = await this.ctx.added();
    const of = sourceOfBrick(functionId, records.map(({ namespace }) => namespace));
    const record = of === undefined ? undefined : records.find(({ namespace }) => namespace === of.namespace);
    if (of === undefined || record?.kind !== 'git') {
      return undefined;
    }
    return gitReferenceText({ repo: of.namespace, commit: (await this.keepAt(record))!, path: of.path });
  }

  async prunePinned(): Promise<void> {
    const now = this.ctx.now().getTime();
    const old = (await readPins(this.ctx.browser.store)).filter(({ pin: { kept } }) => !(now - Date.parse(kept) < KEEP_NEW));
    if (old.length === 0) {
      return;
    }
    const added = await Promise.all((await this.ctx.added()).map((record) => this.ctx.opened(record).catch(() => undefined)));
    const open = added.filter((source) => source !== undefined);
    if (open.length < added.length) {
      return;
    }
    const pinned = new Set<string>();
    for (const { store } of [this.ctx.browser, ...open]) {
      for (const { object } of await store.list(DAGBOARD)) {
        pinsOf(object).forEach((pin) => pinned.add(pin));
      }
    }
    const stale = old.filter(({ pin: { repo, commit } }) => !pinned.has(`${repo}@${commit}`));
    if (stale.length === 0) {
      return;
    }
    await this.ctx.browser.store.write({ delete: stale.map(({ key }) => key) });
    // The git objects then keep only the commits the sources are at and the dagboards still pin
    await this.ctx.collect('git');
    for (const { pin: { repo, commit } } of stale) {
      this.ctx.pinnedCommits.letGo(repo, commit);
    }
  }

  // The commit a git source is at, whose files the workspace keeps from then on, with the source's
  // version tag, and trusted, since the user added the source and reviewed each update before the
  // app read it. With `commit`, it keeps them only when the source is at that commit, and
  // answers undefined otherwise.
  async keepAt(record: SourceRecord, commit?: string): Promise<string | undefined> {
    const { origin } = await this.ctx.connections.readableConnection(record);
    if (origin?.kind !== 'git') {
      throw new RpcError(Code.UNAVAILABLE, `The app can't keep ${record.title}'s files at its commit`);
    }
    if (commit !== undefined && commit !== origin.commit) {
      return undefined;
    }
    const now = this.ctx.now().toISOString();
    const kept = await readPinOf(this.ctx.browser.store, record.namespace, origin.commit);
    if (kept?.trusted === undefined) {
      const tag = versionTag(origin.ref);
      const pin: Pin = kept === undefined
        ? { repo: record.namespace, commit: origin.commit, ...(tag !== undefined && { tag }), kept: now, trusted: now }
        : { ...kept, trusted: now };
      await savePin(this.ctx.browser.store, pin, pinnedKey(record.namespace, origin.commit));
    }
    return origin.commit;
  }

  /**
   * The commit of a git source's library that the workspace runs, which a brick added from the
   * source takes, so the workspace keeps one version of each library rather than one per brick:
   * the one the dagboard being saved pins already, given as `inDagboard`, or else the one the
   * workspace's dagboards pin. Where several are pinned, as by dagboards saved before, it's the
   * one kept last. Only a commit of the repo's that the user trusted counts, never one of their
   * own on the library. Undefined when none does, so a brick takes the commit the source is at.
   */
  async workspaceCommit(record: SourceRecord, inDagboard: Iterable<string>): Promise<string | undefined> {
    const repo = record.namespace;
    const chosen = async (commits: Iterable<string>): Promise<string | undefined> => {
      const pins = await Promise.all([...new Set(commits)].map((commit) => readPinOf(this.ctx.browser.store, repo, commit)));
      const usable = pins.filter((pin): pin is Pin => pin !== undefined && pin.local !== true && pin.trusted !== undefined);
      usable.sort((a, b) => (a.kept === b.kept ? (a.commit < b.commit ? -1 : 1) : a.kept > b.kept ? -1 : 1));
      return usable[0]?.commit;
    };
    const own = await chosen(inDagboard);
    if (own !== undefined) {
      return own;
    }
    const inWorkspace: string[] = [];
    for (const { object } of await this.ctx.browser.store.list(DAGBOARD)) {
      for (const pin of pinsOf(object)) {
        if (pin.startsWith(`${repo}@`)) {
          inWorkspace.push(pin.slice(repo.length + 1));
        }
      }
    }
    return chosen(inWorkspace);
  }

  /** Whether the workspace's copy of a git library's commit has the brick at `path`, false where it can't tell, as when it can't open the commit. */
  async hasBrick(repo: string, commit: string, path: string): Promise<boolean> {
    try {
      const opened = await this.ctx.pinnedCommits.open(repo, commit);
      if (opened === undefined) {
        return false;
      }
      await opened.store.metadata(FUNCTION_INFO, path);
      return true;
    } catch {
      return false;
    }
  }

  // Drops the workspace's pins of a repo's commits, but for the user's own, and lets go of them
  async dropPins(repo: string): Promise<void> {
    const pins = (await readPins(this.ctx.browser.store)).filter(({ pin }) => pin.repo === repo && pin.local !== true);
    if (pins.length === 0) {
      return;
    }
    await this.ctx.browser.store.write({ delete: pins.map(({ key }) => key) });
    for (const { pin: { commit } } of pins) {
      this.ctx.pinnedCommits.letGo(repo, commit);
    }
  }
}
