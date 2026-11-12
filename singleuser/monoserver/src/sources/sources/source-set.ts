// The sources themselves, which Sources (sources.ts) extends with what they hold: the browser
// workspace, the lookups every part makes of a source by its namespace, bucket or brick, and the
// sources the user adds, their list, preview, changes, updates and removal.

import { ROOT_ORG } from '@microquant/contracts/names';
import type {
  AddSourceRequest, ApplyUpdateRequest, MissingDefaultSource, Source, SourcePreview, SourceUpdateReview, SourceUsage, UpdateSourceRequest,
} from '@microquant/contracts/sources';
import type { AddedKind } from '../driver.ts';
import { AddedSources } from './added.ts';
import { SourcesContext, type OpenSource, type SourcesChange, type SourcesOptions } from './context.ts';
import { SourceEnvironments } from './environments.ts';
import { SourcePins } from './pins.ts';

/**
 * The sources themselves: the browser workspace, the lookups of a source, and the sources the user
 * adds. Sources (sources.ts) extends it with what they hold. Each public method delegates to the
 * part of its area, over one SourcesContext, which it shares with Sources, as it does the pins.
 */
export class SourceSet {
  /** The browser workspace. */
  readonly browser: OpenSource;
  protected readonly ctx: SourcesContext;
  private readonly added: AddedSources;
  private readonly environments: SourceEnvironments;
  protected readonly pins: SourcePins;

  constructor(options: SourcesOptions) {
    this.ctx = new SourcesContext(options);
    this.browser = this.ctx.browser;
    this.pins = new SourcePins(this.ctx);
    this.added = new AddedSources(this.ctx, this.pins);
    this.environments = new SourceEnvironments(this.ctx, this.added);
  }

  // What every part looks up (context.ts)
  /**
   * Calls `listener` with each change made to the sources elsewhere: another tab's change of the
   * sources, and the changes of each source open here that its store hears, as another tab's saves
   * there, but never this tab's own. Returns the unsubscribe.
   */
  onChange(listener: (change: SourcesChange) => void): () => void {
    return this.ctx.onChange(listener);
  }

  /** The namespaces of the sources the user added. */
  namespaces(): Promise<string[]> {
    return this.ctx.namespaces();
  }

  /**
   * The namespaces whose bricks the app names `<namespace>/<name>`: the sources the user added,
   * and the libraries the app names short, as the AI's refs keep them (@microquant/contracts' RefContext).
   */
  async refNamespaces(): Promise<string[]> {
    return [...new Set([...(await this.ctx.namespaces()), ...this.ctx.shortLibraries])];
  }

  /**
   * The source a namespace names, open: the browser workspace for `workspace`. Throws NOT_FOUND
   * for one no source has, and UNAVAILABLE for one the app can't read now.
   */
  open(namespace: string): Promise<OpenSource> {
    return this.ctx.open(namespace);
  }

  /**
   * The source an object store request's bucket names: the browser workspace for `workspace` and
   * its own buckets, which start with `_`, such as `_private` and `_OrgSettings`, as no source's
   * name can, and a source the user added by its namespace. Any other bucket of the app's org,
   * `_root`, or of none, such as a removed source's, throws NOT_FOUND with UNKNOWN_SOURCE, so that
   * it never reaches the workspace's same-named objects. Another org's, such as the
   * multi-user edition's that mq-init's fixtures name, is the workspace's, as the edition has one.
   */
  ofBucket(bucket: string, org = ROOT_ORG): Promise<OpenSource> {
    return this.ctx.ofBucket(bucket, org);
  }

  /**
   * The source of a brick's id in the app, and the brick's name there: the browser workspace for
   * `_private/<name>` and `workspace/<name>`, a source the user added for
   * `<namespace>/<module.path>`, and the git library's commit the workspace keeps for
   * `<repo>@<commit>/<module.path>`. Undefined for any other id, such as a library's, or a commit the
   * workspace doesn't keep. Throws FAILED_PRECONDITION, with UNTRUSTED_SOURCE, for a commit whose
   * code the user hasn't trusted, and UNAVAILABLE for one the app can't open.
   */
  ofBrick(functionId: string): Promise<{ source: OpenSource; name: string } | undefined> {
    return this.ctx.ofBrick(functionId);
  }

  /** The sources the user added that the app can read now, by namespace. */
  readable(): Promise<OpenSource[]> {
    return this.ctx.readable();
  }

  /** A source's brick's id in the app: `_private/<name>` in the browser workspace, `<namespace>/<name>` in another. */
  brickId(source: OpenSource, name: string): string {
    return this.ctx.brickId(source, name);
  }

  /** A source's title, by namespace. */
  title(namespace: string): Promise<string> {
    return this.ctx.title(namespace);
  }

  /** Stops hearing other tabs' changes, and lets go of the sources the user added. */
  close(): void {
    this.ctx.close();
  }

  // Adding and removing sources (added.ts)
  /** The sources: the browser workspace first, then those the user added, in the order they were added, and the default sources the workspace has. */
  list(): Promise<Source[]> {
    return this.added.list();
  }

  /** The app's default sources the workspace doesn't have, as the user removed them. */
  missingDefaults(): Promise<MissingDefaultSource[]> {
    return this.added.missingDefaults();
  }

  /**
   * Adds back the app's default sources the workspace doesn't have, each at the release tag the app
   * names. FAILED_PRECONDITION for an app with none.
   */
  addDefaults(): Promise<void> {
    return this.added.addDefaults();
  }

  /** The kinds the user may add, those the drivers are of, in SOURCE_KINDS' order. */
  kinds(): AddedKind[] {
    return this.added.kinds();
  }

  /**
   * Adds a source, through its kind's driver, and answers with it. A local source gets the name
   * the request asks for, or one from its library's name. Throws UNIMPLEMENTED for a kind the app
   * can't add, INVALID_ARGUMENT for a name a source can't have, ALREADY_EXISTS for a published
   * source added already, FAILED_PRECONDITION, with NOT_A_WORKSPACE, for a place that isn't a
   * dagboard workspace, and FAILED_PRECONDITION, with READ_ONLY_SOURCE, for read-write where the
   * app may not write, as well as the driver's refusals. Unless the request accepts the differences
   * its preview showed, it throws INVALID_ARGUMENT for a library that declares a package off the
   * managed Python environment's allow-list, or an R library that declares one off the managed R
   * environment's base and allow-list, naming it, and FAILED_PRECONDITION for one that
   * requires a newer release of the environment than the app's. A library that requires a newer
   * release than the workspace's leads to the update, which requiringLibraries() names it in.
   */
  add(request: AddSourceRequest): Promise<Source> {
    return this.added.add(request);
  }

  /**
   * Changes a source the user added: its local name, title or access. Throws NOT_FOUND for a
   * namespace no source has, FAILED_PRECONDITION for the browser workspace, which doesn't change,
   * and as add() does.
   */
  update(request: UpdateSourceRequest): Promise<Source> {
    return this.added.update(request);
  }

  /**
   * Forgets a source the user added, with what this browser keeps of it outside the workspace,
   * such as its folder's working copy, and leaves its files as they are. The workspace keeps the
   * commits of it that dagboards pin, unless `removePinned`, which drops them, but for the user's
   * own, so those dagboards' bricks are missing. NOT_FOUND for none, and FAILED_PRECONDITION
   * for the browser workspace and, with BUILT_IN_SOURCE, a built-in one.
   */
  remove(namespace: string, options: { removePinned?: boolean } = {}): Promise<void> {
    return this.added.remove(namespace, options);
  }

  /**
   * What removing a source the user added takes with it: the dagboards of the browser
   * workspace and the other sources it can read now that use its bricks, by a commit of it they pin
   * that isn't the user's own, or by its namespace, and its own dagboards, which leave with it.
   * Throws as remove() does.
   */
  usage(namespace: string): Promise<SourceUsage> {
    return this.added.usage(namespace);
  }

  /**
   * What a source has now beside what the app reads of it, file by file, for the user to review
   * before applyUpdate(): a git source's ref's newest commit, and the commits since the
   * one it's pinned at. Throws NOT_FOUND as open() does, FAILED_PRECONDITION for a source whose
   * kind has no versions, UNAVAILABLE for one the app can't read now, and as reading it does.
   */
  reviewUpdate(namespace: string): Promise<SourceUpdateReview> {
    return this.added.reviewUpdate(namespace);
  }

  /**
   * Reads a source at `version`, which its review answered, from then on: its record pins it, so
   * the app's next start and its other tabs read it too. Throws as reviewUpdate() does,
   * INVALID_ARGUMENT for a version that can't be the source's, and UNAVAILABLE when the app can't
   * read the source at it, which leaves it at the version it was.
   */
  applyUpdate(request: ApplyUpdateRequest): Promise<Source> {
    return this.added.applyUpdate(request);
  }

  // Environments (environments.ts)
  /**
   * The source a request to add one names, as add() would add it, with where the environment it
   * was made in differs from the workspace's, and the update the app proposes, adding nothing and
   * keeping nothing that only the source would need. Throws as add() does, but for the
   * differences, which the preview lists instead.
   */
  preview(request: AddSourceRequest): Promise<SourcePreview> {
    return this.environments.preview(request);
  }

  /** The libraries of the sources the user added that require a release of the managed Python environment, each with it. */
  requiringLibraries(): Promise<{ name: string; source: string; release: string }[]> {
    return this.environments.requiringLibraries();
  }
}
