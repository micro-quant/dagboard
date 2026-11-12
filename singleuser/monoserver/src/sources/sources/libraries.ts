// The sources (sources.ts): the libraries their bricks are. What a git library's bricks may import, the library of a commit the workspace keeps, and what a dagboard
// needs of the libraries: the note on the default library it was built with, and the git libraries'
// commits it pins whose code the user hasn't trusted.

import type { LibraryNote, LibraryNoteRequest, NeededLibraries, NeededLibrary } from '@microquant/contracts/sources';
import { dagboardLibraryNote } from '../../bundles/library-note.ts';
import type { BrickImports } from '../../registry/imports.ts';
import { pinnedBricksOf } from '../dagboard-bricks.ts';
import { readPinOf } from '../pinned.ts';
import { DAGBOARD, type OpenSource, type SourcesContext } from './context.ts';
import type { SourcePins } from './pins.ts';

/** The libraries of the sources, for Sources. */
export class SourceLibraries {
  private readonly ctx: SourcesContext;
  private readonly pins: SourcePins;

  constructor(ctx: SourcesContext, pins: SourcePins) {
    this.ctx = ctx;
    this.pins = pins;
  }

  async brickImports(source: OpenSource): Promise<BrickImports | undefined> {
    if (source.origin?.kind !== 'git' || source.library === undefined) {
      return undefined;
    }
    const names = new Set([await this.ctx.browserLibrary(), ...(await this.ctx.added()).map(({ library }) => library), ...(await this.ctx.pinnedCommits.libraries())]);
    const app = new Set(this.ctx.libraries());
    return { library: source.library, refused: [...names].filter((name) => name !== source.library && !app.has(name)).sort() };
  }

  async pinnedLibrary(repo: string, commit: string): Promise<string | undefined> {
    return this.ctx.pinnedCommits.open(repo, commit).then((source) => source?.library, () => undefined);
  }

  async libraryNote({ bucket, id }: LibraryNoteRequest): Promise<LibraryNote | null> {
    return dagboardLibraryNote((await this.ctx.ofBucket(bucket)).store, id, this.ctx.appLibrary(), this.ctx.libraryReleases);
  }

  async neededLibraries({ bucket, id }: LibraryNoteRequest): Promise<NeededLibraries> {
    const { object } = await (await this.ctx.ofBucket(bucket)).store.get(DAGBOARD, id);
    const records = await this.ctx.added();
    const needed: NeededLibrary[] = [];
    for (const library of pinnedBricksOf(object)) {
      let pin = await readPinOf(this.ctx.browser.store, library.repo, library.commit);
      const record = records.find(({ namespace, kind }) => namespace === library.repo && kind === 'git');
      if (pin?.trusted === undefined && record !== undefined && (await this.pins.keepAt(record, library.commit).catch(() => undefined)) !== undefined) {
        pin = await readPinOf(this.ctx.browser.store, library.repo, library.commit);
      }
      if (pin?.trusted === undefined) {
        needed.push({ ...library, bricks: library.bricks.sort(), kept: pin !== undefined });
      }
    }
    needed.sort((a, b) => (a.repo === b.repo ? (a.commit < b.commit ? -1 : 1) : a.repo < b.repo ? -1 : 1));
    return { libraries: needed };
  }
}
