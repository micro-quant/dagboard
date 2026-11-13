// A folder's sync, the step that decides what to do with each path (sync.ts).

import { SYNC_REPLACE_LIMIT, type SyncChange, type SyncFirst, type SyncReview } from '@microquant/contracts/storage';
import { REPO_WIDGETS } from '@microquant/contracts/widget-packages';
import { compare } from '../../../bundles/files.ts';
import { brickOfPath, committedResults, remoteOf, REPO_USER_SETTINGS, titleOf } from '../../../bundles/repo.ts';
import { writeFile } from '../handles.ts';
import { DAGBOARDS, DATA, fatal, fold, foldersOf, keptPlace, type Outcome, snapshotOf, SNAPSHOTS } from './state.ts';
import { SyncReader } from './read.ts';

// What the plan does to a path that deletes or replaces the working copy's side
const GOING = new Set<Outcome>(['removeLocal', 'removeBoth', 'pull']);

export abstract class SyncPlanner extends SyncReader {
  // The paths whose working copy's side the user chose to keep, of those the sync would delete or
  // replace there: the folder gets them, as at a first sync. Where the user kept the working copy's
  // workspace whole, over the folder's, the folder loses those the working copy doesn't have.
  protected readonly keeping = new Set<string>();
  // The paths whose folder's side the user chose to keep, as they kept the folder's workspace over
  // the working copy's: the working copy gets them, and loses those the folder doesn't have
  protected readonly taking = new Set<string>();
  // Whether the user kept one side's workspace whole, over the other's
  private whole = false;

  // ** What to do ** //

  // What to do with each path: see the comment at the top
  protected decide(): void {
    const paths = new Set([...this.locals.keys(), ...this.remotes.keys(), ...this.base.keys()].filter((path) => this.keyOf(path) === path || path.startsWith(SNAPSHOTS)));
    const sides = this.decidePaths(paths);
    this.followDagboards(paths, sides);
    this.leaveCaseClashes();
  }

  // Each path's outcome, but for one left alone or skipped. Answers the side each dagboard that
  // moves takes, by its snapshot's path.
  private decidePaths(paths: Set<string>): Map<string, 'local' | 'folder'> {
    const sides = new Map<string, 'local' | 'folder'>();
    for (const path of [...paths].sort(compare)) {
      if (this.plan.get(path) === 'leave' || this.remotes.get(path)?.skipped) {
        continue;
      }
      const outcome = this.outcome(path);
      this.plan.set(path, outcome);
      if (path.startsWith(DAGBOARDS)) {
        const side = this.side(path, outcome);
        if (side !== undefined) {
          sides.set(snapshotOf(path), side);
        }
      }
    }
    return sides;
  }

  // A snapshot follows its dagboard's side, when the dagboard moved: `sides` has its side by the
  // snapshot's path
  private followDagboards(paths: Set<string>, sides: Map<string, 'local' | 'folder'>): void {
    for (const path of paths) {
      const side = sides.get(path);
      if (side === undefined || !this.plan.has(path) || this.plan.get(path) === 'leave') {
        continue;
      }
      this.plan.set(path, this.snapshotOutcome(path, side));
    }
  }

  // The outcome for a snapshot whose dagboard takes `side`. A dagboard the folder changed or
  // removed while its snapshot there stayed as it was, as a git pull, an edit in the folder or the
  // account's tools leave it, has no snapshot that matches its DAG: it goes from both sides.
  private snapshotOutcome(path: string, side: 'local' | 'folder'): Outcome {
    const local = this.locals.get(path);
    const remote = this.remotes.get(path);
    const stale = side === 'folder' && remote?.hash !== undefined && remote.hash === this.base.get(path)?.hash;
    if (stale) {
      return local ? 'removeBoth' : 'removeFolder';
    }
    if (local !== undefined && remote !== undefined && local.hash === remote.hash) {
      return 'record';
    }
    if (side === 'local') {
      return local ? 'push' : remote ? 'removeFolder' : 'forget';
    }
    return remote ? 'pull' : local ? 'removeLocal' : 'forget';
  }

  // A file written where the folder has another whose name differs only in case would replace it
  // on macOS and Windows, so it's left, and waits for that one to go. So is one whose folder, or a
  // folder it's in, differs only in case from one the folder has, which those disks would write it
  // into, and the next sync would read under the other folder's name.
  private leaveCaseClashes(): void {
    const names = new Set<string>();
    this.remotes.forEach((remote, path) => {
      if (this.plan.get(path) !== 'removeFolder') {
        names.add(fold(remote.file.path));
      }
    });
    const folders = new Map([...this.folders].map(([folded, spelt]) => [folded, new Set(spelt)]));
    const clashes = (path: string) => names.has(fold(path)) || foldersOf(path).some((folder) => {
      const spelt = folders.get(fold(folder));
      return spelt !== undefined && !spelt.has(folder);
    });
    for (const [path, outcome] of [...this.plan].sort(([a], [b]) => compare(a, b))) {
      if (outcome === 'push' && !this.remotes.has(path)) {
        if (clashes(path)) {
          this.leave(path);
        } else {
          names.add(fold(path));
          foldersOf(path).forEach((folder) => folders.set(fold(folder), (folders.get(fold(folder)) ?? new Set()).add(folder)));
        }
      }
    }
  }

  // The outcome for a path, from each side's state and the last sync's
  private outcome(path: string): Outcome {
    const local = this.locals.get(path);
    const remote = this.remotes.get(path);
    const base = this.base.get(path);
    const l = local?.hash;
    const f = remote?.hash;
    const b = base?.hash;
    // A path kept goes to the folder: a conflict that the working copy wins where the folder has
    // another version, which conflicts/ keeps, and one the working copy doesn't have goes from it.
    // A path taken comes from the folder, or goes from the working copy.
    if (this.keeping.has(path) && l !== f && (local !== undefined || this.whole)) {
      return local === undefined ? 'removeFolder' : remote === undefined ? 'push' : 'conflict';
    }
    if (this.taking.has(path) && l !== f) {
      return remote === undefined ? 'removeLocal' : 'pull';
    }
    if (l === f) {
      return l === undefined ? (b === undefined ? 'none' : 'forget')
        : l === b && remote!.blob.lastModified === base!.lastModified && remote!.blob.size === base!.size ? 'none' : 'record';
    }
    if (f === b) {
      return local === undefined ? 'removeFolder' : 'push';
    }
    if (l === b) {
      return remote !== undefined ? 'pull' : path.startsWith(DATA) ? 'push' : 'removeLocal';
    }
    // Both changed: a delete against a change keeps the change
    if (local === undefined) {
      return 'pull';
    }
    if (remote === undefined) {
      return 'push';
    }
    return 'conflict';
  }

  // The side whose state a dagboard takes, when it moves
  private side(path: string, outcome: Outcome): 'local' | 'folder' | undefined {
    switch (outcome) {
      case 'push':
      case 'removeFolder':
        return 'local';
      case 'pull':
      case 'removeLocal':
        return 'folder';
      case 'conflict':
        return this.winner(path);
      default:
        return undefined;
    }
  }

  // Of two changes, the newer: the object's mtime against the file's. A data file has no mtime, so
  // the working copy's wins, as it does a tie.
  private winner(path: string): 'local' | 'folder' {
    if (this.keeping.has(path)) {
      return 'local';
    }
    const local = this.locals.get(path)!;
    const remote = this.remotes.get(path)!;
    return local.time !== undefined && remote.blob.lastModified > local.time ? 'folder' : 'local';
  }

  // ** What to ask first ** //

  // What the plan would delete and replace in the working copy that the user agrees to first, or
  // undefined when there's nothing to ask: anything the folder no longer has that the working copy
  // didn't delete, as a folder that kept its pyproject.toml and lost the rest has it, and the files
  // whose folder's version replaces theirs, once they're more than SYNC_REPLACE_LIMIT. A snapshot
  // follows its dagboard, and a conflict's loser is copied to conflicts/, so neither counts.
  protected reviewOf(): SyncReview | undefined {
    const going = this.goingOf();
    return going.deleted.length > 0 || going.replaced.length > SYNC_REPLACE_LIMIT ? going : undefined;
  }

  // All the plan would delete and replace in the working copy, a snapshot but with its dagboard
  protected goingOf(): SyncReview {
    const deleted: SyncChange[] = [];
    const replaced: SyncChange[] = [];
    for (const [path, outcome] of [...this.plan].sort(([a], [b]) => compare(a, b))) {
      if (path.startsWith(SNAPSHOTS) || !this.locals.has(path)) {
        continue;
      }
      if (outcome === 'removeLocal' || outcome === 'removeBoth') {
        deleted.push(this.changeOf(path));
      } else if (outcome === 'pull') {
        replaced.push(this.changeOf(path));
      }
    }
    return { deleted, replaced };
  }

  // What the first sync with the folder would add to it, from the working copy, and to the working
  // copy, from the folder, which the user sees first, even though it deletes nothing: undefined when
  // it adds nothing, as when both sides are the same already. A snapshot follows its dagboard, and a
  // path both sides have is a conflict, whose loser is copied to conflicts/, so neither counts. A
  // folder that keeps another workspace merges nothing: the review names each side's workspace.
  protected firstReviewOf(): SyncReview | undefined {
    const another = this.anotherOf();
    if (another !== undefined) {
      return { deleted: [], replaced: [], first: { ...another, another: true } };
    }
    const toFolder: SyncChange[] = [];
    const toBrowser: SyncChange[] = [];
    for (const [path, outcome] of [...this.plan].sort(([a], [b]) => compare(a, b))) {
      if (path.startsWith(SNAPSHOTS)) {
        continue;
      }
      if (outcome === 'push' && !this.remotes.has(path)) {
        toFolder.push(this.changeOf(path));
      } else if (outcome === 'pull' && !this.locals.has(path)) {
        toBrowser.push(this.changeOf(path));
      }
    }
    return toFolder.length + toBrowser.length > 0 ? { deleted: [], replaced: [], first: { toFolder, toBrowser } } : undefined;
  }

  // Each side's workspace, its dagboards, bricks, widgets and data files, where the folder keeps
  // another one than the working copy: both have some, and none is the same on both sides, so the
  // two have nothing in common that a merge would keep in step. Undefined otherwise. The settings
  // files don't count, since every workspace has them, nor does a path the sync leaves alone.
  private anotherOf(): Pick<SyncFirst, 'toFolder' | 'toBrowser'> | undefined {
    const toFolder: SyncChange[] = [];
    const toBrowser: SyncChange[] = [];
    for (const path of this.contentPaths()) {
      const local = this.locals.get(path);
      const remote = this.remotes.get(path);
      if (local !== undefined && remote !== undefined && local.hash === remote.hash) {
        return undefined;
      }
      const change = this.changeOf(path);
      if (local !== undefined) {
        toFolder.push(change);
      }
      if (remote !== undefined) {
        toBrowser.push(change);
      }
    }
    return toFolder.length > 0 && toBrowser.length > 0 ? { toFolder, toBrowser } : undefined;
  }

  // Keeps one side's workspace where the folder keeps another one, as the user chose: each path
  // takes that side, a snapshot too, but for a settings file only one side has, which syncs as at
  // any first sync, and a data file only the working copy has, which it never deletes
  protected keepWorkspace(side: 'local' | 'folder'): void {
    this.whole = true;
    const content = new Set(this.contentPaths());
    for (const [path, outcome] of this.plan) {
      const both = this.locals.has(path) && this.remotes.has(path);
      if (outcome === 'leave' || (!both && !content.has(path) && !path.startsWith(SNAPSHOTS))) {
        continue;
      }
      if (side === 'local') {
        this.keeping.add(path);
      } else if (this.remotes.has(path) || !path.startsWith(DATA)) {
        this.taking.add(path);
      }
    }
    this.decide();
  }

  // The plan's paths of dagboards, bricks, widgets and data files, in order, a snapshot but with its dagboard
  protected contentPaths(): string[] {
    return [...this.plan].filter(([path, outcome]) => outcome !== 'leave' && !path.startsWith(SNAPSHOTS) && this.changeOf(path).kind !== 'settings')
      .map(([path]) => path).sort(compare);
  }

  // A path's change as the user names it
  private changeOf(path: string): SyncChange {
    const title = path.startsWith(DAGBOARDS) ? titleOf(path) : undefined;
    if (title !== undefined) {
      return { kind: 'dagboard', name: title, path };
    }
    if (path.startsWith(DATA)) {
      return { kind: 'data', name: path.slice(DATA.length), path };
    }
    if (path.startsWith(REPO_WIDGETS)) {
      return { kind: 'widget', name: path.slice(REPO_WIDGETS.length).replace(/\/$/, ''), path };
    }
    const brick = path.startsWith(`${this.library}/`) ? brickOfPath(path.slice(this.library.length + 1)) : undefined;
    return brick === undefined ? { kind: 'settings', name: path, path } : { kind: 'brick', name: brick, path };
  }

  // A copy of the working copy's side of each path the user agreed the sync deletes or replaces, in
  // conflicts/<time>/<path>, as a conflict's loser has, before the sync does it, and of the
  // snapshots that go with them, beside their dagboards' copies, so an undo can bring each back.
  // Answers the paths it kept.
  protected async keepCopies(review: SyncReview): Promise<string[]> {
    const snapshots = [...this.plan].filter(([path, outcome]) => path.startsWith(SNAPSHOTS) && GOING.has(outcome)).map(([path]) => path);
    const kept: string[] = [];
    for (const path of [...review.deleted.map((change) => change.path), ...review.replaced.map((change) => change.path), ...snapshots.sort(compare)]) {
      const local = this.locals.get(path);
      if (local === undefined) {
        continue;
      }
      kept.push(path);
      for (const [file, bytes] of this.filesOf(path, local.part())) {
        const copy = `conflicts/${this.stamp}/${keptPlace(file)}`;
        this.check();
        await writeFile(this.o.folder, copy, bytes);
        this.report.conflicts.push(copy);
      }
    }
    return kept;
  }

  // Each conflict's loser, copied to conflicts/<time>/<path> before the winner replaces it, and
  // each file a kept workspace removes from the folder, before it goes. An empty data file, which a
  // write stopped half-way leaves, loses nothing.
  protected async copyConflicts(): Promise<void> {
    for (const [path, outcome] of this.plan) {
      if (outcome === 'removeFolder' && this.whole && this.keeping.has(path)) {
        await this.copyRemoved(path);
        continue;
      }
      if (outcome !== 'conflict') {
        continue;
      }
      const winner = this.winner(path);
      const remote = this.remotes.get(path)!;
      if (!(winner === 'local' && remote.blob.size === 0)) {
        if (!(await this.read(path, remote))) {
          this.plan.set(path, 'leave');
          continue;
        }
        // The loser's file, or a widget's files
        const copies = winner === 'local' ? (remote.contents ?? new Map([[remote.file.path, remote.bytes!]])) : this.filesOf(path, this.locals.get(path)!.part());
        try {
          for (const [file, bytes] of copies) {
            const copy = `conflicts/${this.stamp}/${file}`;
            this.check();
            await writeFile(this.o.folder, copy, bytes);
            this.report.conflicts.push(copy);
          }
        } catch (err) {
          fatal(err);
          this.leave(path);
          continue;
        }
      }
      this.plan.set(path, winner === 'local' ? 'push' : 'pull');
    }
  }

  // A copy of the folder's file at a path the sync removes from it, or a widget's files, in
  // conflicts/<time>/, or the path is left alone when it can't be read or copied
  private async copyRemoved(path: string): Promise<void> {
    const remote = this.remotes.get(path)!;
    if (!(await this.read(path, remote))) {
      this.plan.set(path, 'leave');
      return;
    }
    try {
      for (const [file, bytes] of remote.contents ?? new Map([[remote.file.path, remote.bytes!]])) {
        const copy = `conflicts/${this.stamp}/${file}`;
        this.check();
        await writeFile(this.o.folder, copy, bytes);
        this.report.conflicts.push(copy);
      }
    } catch (err) {
      fatal(err);
      this.leave(path);
    }
  }

  // The dagboards whose results are kept with them, as the user's settings will say after the sync
  protected keepResults(): void {
    const outcome = this.plan.get(REPO_USER_SETTINGS);
    const part = outcome === 'pull' ? this.remotes.get(REPO_USER_SETTINGS)?.part : this.locals.get(REPO_USER_SETTINGS)?.part();
    this.committed = committedResults(part?.kind === 'user' ? part.userSettings : undefined);
    this.repo = remoteOf(part?.kind === 'user' ? part.userSettings : undefined);
  }
}
