// The workspace's forks as refs of a `.git` that the app writes in the workspace's folder in a
// cloud drive or the subscriber's account, where each fork the lock pins is the ref
//
//   refs/dagboard/forks/main/<local branch>
//
// at its copy (sources/git-fork-refs.ts), as a folder on the device keeps it (folder/forks.ts),
// which this reads the same way and checks the same way before it writes. Only the way the
// objects and refs are kept differs. A drive takes each file in a request of its own, and its sync
// clients don't keep git's many small files whole, so this `.git` holds packs alone:
//
//   .git/dagboard                       the app's marker, as the device's history repo has it
//   .git/HEAD                           ref: refs/heads/main, a branch with no commit
//   .git/objects/pack/pack-<sum>.pack   the copies' objects, and the pack's index, .idx
//   .git/packed-refs                    the forks' refs
//   .git/refs/heads/, .git/refs/tags/   empty, so git reads the folder as a repo
//
// with no loose object or ref, index or config, so the folder, downloaded, is a repo that `git log`,
// `git fsck` and `git push origin 'refs/dagboard/*:refs/dagboard/*'` read as git's own.
//
// One pack holds what the forks' refs reach. A write that moves a ref writes the pack of what they
// reach then, unless the repo has that pack already, then packed-refs, and then removes each pack
// that held only what they reach now or reached before: a pack with anything else, such as one
// that `git gc` wrote of a device folder's history, stays. A sync that changes no fork writes
// nothing, and one that does takes a few requests, whatever the fork's size. A pack the drive
// refuses, as Dropbox does past 150 MB in one upload, or the account past a file's size or the
// plan's allowance, leaves the refs where they were, so the sync keeps the forks in the folder's
// pack instead.

import { forkRefs } from '../../sources/git-fork-refs.ts';
import { objectSha, type PackObject } from '../../sources/git-pack.ts';
import { copiesFrom, FolderForks, packedRefs, removeLooseRef, type RefMove } from '../folder/forks.ts';
import type { GitRepo } from '../folder/git.ts';
import { writePackFiles } from '../folder/git/pack-write.ts';
import { findFile, writeFile, type FolderHandle } from '../folder/handles.ts';

// The refs of every workspace branch's forks
const FORKS = forkRefs('').slice(0, -1);
const PACKS = 'objects/pack';
// The header git writes in packed-refs: its refs in order, each tag's with the object it peels to
const PACKED_HEADER = '# pack-refs with: peeled fully-peeled sorted ';

/** The forks of the workspace kept in a drive's folder, as refs of a packs-only `.git` that the app makes there with `make`. */
export class DriveForks extends FolderForks {
  protected override async keep(dir: FolderHandle, repo: GitRepo, refs: readonly RefMove[], objects: readonly PackObject[]): Promise<void> {
    const given = new Map<string, PackObject>();
    for (const object of objects) {
      given.set(await objectSha(object), object);
    }
    const before = await repo.refsUnder(FORKS);
    const after = new Map(before);
    for (const { ref, to } of refs) {
      const name = ref.slice(FORKS.length);
      if (to === undefined) {
        after.delete(name);
      } else {
        after.set(name, to);
      }
    }
    const reached = await copiesFrom(after.values(), async (id) => given.get(id) ?? (await repo.load(id)));
    const reachedBefore = await copiesFrom(before.values(), (id) => repo.load(id));
    const packs = await repo.packIds();

    let written: string | undefined;
    if (reached.size > 0) {
      const files = await writePackFiles([...reached.values()]);
      written = files.name;
      if (!packs.some(({ name }) => name === files.name)) {
        // The pack first, so an index never names a pack that isn't there
        await writeFile(dir, `${PACKS}/${files.name}.pack`, files.pack);
        await writeFile(dir, `${PACKS}/${files.name}.idx`, files.index);
      }
    }

    const text = await packedRefs(dir);
    const next = withRefs(text, new Map(refs.map(({ ref, to }) => [ref, to])));
    if (next !== (text ?? '')) {
      await writeFile(dir, 'packed-refs', new TextEncoder().encode(next));
    }
    // A loose ref would hide the packed one
    for (const { ref } of refs) {
      await removeLooseRef(dir, ref);
    }

    for (const { name, ids } of packs) {
      if (name !== written && ids.every((id) => reached.has(id) || reachedBefore.has(id))) {
        await removeFile(dir, `${PACKS}/${name}.idx`);
        await removeFile(dir, `${PACKS}/${name}.pack`);
      }
    }
  }
}

// packed-refs with each ref of `moves` at its object, or without it where that's undefined, the
// others as they were, in the order of their names, as git sorts them
function withRefs(text: string | undefined, moves: ReadonlyMap<string, string | undefined>): string {
  const lines = (text ?? '').split('\n').filter((line) => line !== '');
  const header = lines[0]?.startsWith('#') === true ? lines.shift()! : PACKED_HEADER;
  // Each ref's line, with the line that gives the object a tag of it peels to
  const entries = new Map<string, string[]>();
  let last: string[] | undefined;
  for (const line of lines) {
    if (line.startsWith('^') && last !== undefined) {
      last.push(line);
      continue;
    }
    const name = line.split(/\s+/)[1];
    if (name === undefined) {
      continue;
    }
    last = [line];
    entries.set(name, last);
  }
  for (const [ref, to] of moves) {
    if (to === undefined) {
      entries.delete(ref);
    } else {
      entries.set(ref, [`${to} ${ref}`]);
    }
  }
  const names = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (text === undefined && names.length === 0) {
    return '';
  }
  return [header, ...names.flatMap((name) => entries.get(name)!)].map((line) => `${line}\n`).join('');
}

async function removeFile(dir: FolderHandle, path: string): Promise<void> {
  const file = await findFile(dir, path);
  if (file !== undefined) {
    await file.parent.removeEntry(file.handle.name);
  }
}
