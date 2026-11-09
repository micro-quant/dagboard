// The sources the user lets outside widget packages come from: none until the user adds
// one, so the app downloads no package until then. The first kind is npm's public registry.
// Removing a source keeps the packages already installed from it, since each is kept with the
// workspace, pinned. Beside them are the publishers the user allows packages from: npm
// scopes, such as `@acme`, and npm users' names. The store keeps them all in one object,
// PACKAGE_SOURCES, a google.protobuf.Struct as the packages' are, each list in the order its
// entries were added:
//
//   widget.sources   {"sources": [{"kind": "npm", "url": "https://registry.npmjs.org", "added": "<RFC 3339>"}],
//                     "publishers": [{"channel": "npm", "publisher": "@acme", "added": "<RFC 3339>"}]}
//
// A workspace's export and its folder leave it out, so each workspace chooses its own sources and
// publishers.
//
// A package is downloaded by its name only from a source the user added, and only when
// it's from a publisher the user allows and has a provenance attestation that verifies against
// Sigstore's trusted root. Its tarball is checked against the registry's SHA-512
// (@microquant/contracts/npm-registry) before it's installed, pinned by its SHA-256, with its
// reference, such as `npm:@acme/candlestick@1.2.0`, and the repo and commit it was built from.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { downloadPackage, NpmRegistryError, type DownloadedPackage, type Fetch } from '@microquant/contracts/npm-registry';
import type { TrustedRoot } from '@microquant/contracts/provenance';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  isPublisher, npmRef, NPM_REGISTRY, type AddAllowedPublisherRequest, type AddPackageSourceRequest, type AllowedPublisher, type PackageSource, type PackageSpec,
  type RemoveAllowedPublisherRequest,
} from '@microquant/contracts/widget-packages';
import { isObject } from '../json.ts';
import type { ObjectKey, ObjectStore } from '../store/object-store.ts';
import { WIDGET_PREFIX, WIDGET_TYPE } from './installed.ts';

/** The object the sources and publishers are kept in. Its id isn't under the packages' `widget/`. */
export const PACKAGE_SOURCES: ObjectKey = { type: WIDGET_TYPE, id: 'widget.sources' };

/** Whether an object is an installed package's, or the one the sources and publishers are kept in. */
export const isWidgetObject = ({ type, id }: ObjectKey): boolean =>
  type === WIDGET_TYPE && (id === PACKAGE_SOURCES.id || id.startsWith(WIDGET_PREFIX));

interface PackageSourcesOptions {
  store: ObjectStore;
  /** The clock for when a source is added. */
  now?: () => Date;
  /** How packages are downloaded from a source. Default: the global fetch. */
  fetch?: Fetch;
  /** The trusted root packages' provenance is verified against. Default: Sigstore's public-good instance's. */
  trustedRoot?: TrustedRoot;
}

export class PackageSources {
  private readonly store: ObjectStore;
  private readonly now: () => Date;
  private readonly fetch?: Fetch;
  private readonly trustedRoot?: TrustedRoot;
  // The adds and removes, one at a time: each reads the one object every source and publisher is
  // kept in and writes it back whole, so two at once would each write back the lists they read,
  // and one change would be lost
  private queue: Promise<unknown> = Promise.resolve();

  constructor({ store, now = () => new Date(), fetch, trustedRoot }: PackageSourcesOptions) {
    this.store = store;
    this.now = now;
    this.fetch = fetch;
    this.trustedRoot = trustedRoot;
  }

  /** The sources, in the order they were added, or none. */
  async list(): Promise<PackageSource[]> {
    return (await this.read()).sources;
  }

  /**
   * Adds a source, and answers with it: the one already there when it was added before. Throws
   * INVALID_ARGUMENT for one that isn't npm's public registry, the only source for now.
   */
  async add({ kind, url }: AddPackageSourceRequest): Promise<PackageSource> {
    if (kind !== 'npm' || url.replace(/\/+$/, '') !== NPM_REGISTRY) {
      throw new RpcError(Code.INVALID_ARGUMENT, `The only source packages may come from, for now, is npm's public registry, ${NPM_REGISTRY}`);
    }
    return this.serially(async () => {
      const { sources, publishers } = await this.read();
      const added = sources.find((source) => source.url === NPM_REGISTRY);
      if (added !== undefined) {
        return added;
      }
      const source: PackageSource = { kind, url: NPM_REGISTRY, added: this.now().toISOString() };
      await this.save([...sources, source], publishers);
      return source;
    });
  }

  /** Removes the source at `url`, keeping the packages installed from it. Throws NOT_FOUND when it isn't added. */
  remove(url: string): Promise<void> {
    return this.serially(async () => {
      const { sources, publishers } = await this.read();
      const kept = sources.filter((source) => source.url !== url.replace(/\/+$/, ''));
      if (kept.length === sources.length) {
        throw new RpcError(Code.NOT_FOUND, `${url} isn't a source`);
      }
      await this.save(kept, publishers);
    });
  }

  /** The publishers the user allows packages from, in the order they were allowed, or none. */
  async listPublishers(): Promise<AllowedPublisher[]> {
    return (await this.read()).publishers;
  }

  /**
   * Allows packages from `publisher`, an npm scope or an npm user's name, in lower case, and answers
   * with it: the one already there when it was allowed before. Throws INVALID_ARGUMENT for one that
   * npm doesn't spell so.
   */
  async addPublisher({ channel, publisher }: AddAllowedPublisherRequest): Promise<AllowedPublisher> {
    const spelt = publisher.trim().toLowerCase();
    if (channel !== 'npm' || !isPublisher(spelt)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(publisher)} isn't an npm scope, such as @acme, or an npm user's name, such as acme-bot`);
    }
    return this.serially(async () => {
      const { sources, publishers } = await this.read();
      const allowed = publishers.find((entry) => entry.publisher === spelt);
      if (allowed !== undefined) {
        return allowed;
      }
      const entry: AllowedPublisher = { channel, publisher: spelt, added: this.now().toISOString() };
      await this.save(sources, [...publishers, entry]);
      return entry;
    });
  }

  /** No longer allows packages from `publisher`, keeping the packages installed from it. Throws NOT_FOUND when it isn't allowed. */
  removePublisher({ channel, publisher }: RemoveAllowedPublisherRequest): Promise<void> {
    return this.serially(async () => {
      const { sources, publishers } = await this.read();
      const spelt = publisher.trim().toLowerCase();
      const kept = publishers.filter((entry) => entry.channel !== channel || entry.publisher !== spelt);
      if (kept.length === publishers.length) {
        throw new RpcError(Code.NOT_FOUND, `${publisher} isn't a publisher you allow`);
      }
      await this.save(sources, kept);
    });
  }

  /**
   * Downloads the package `name`, at `version` or its latest, from the source at `url`, when it's
   * from a publisher the user allows and its provenance verifies, checked against the
   * source's SHA-512. Answers with it, its provenance, the name it's installed from, such as
   * `registry.npmjs.org/@acme/candlestick`, its reference, such as `npm:@acme/candlestick@1.2.0`, and
   * the registry. Throws FAILED_PRECONDITION for a source the user hasn't added, a package that
   * fails either check, saying which, or a tarball the source doesn't vouch for, INVALID_ARGUMENT
   * for a name or version npm doesn't spell so, NOT_FOUND for a package or version the source
   * hasn't, and UNAVAILABLE when it can't be reached.
   */
  async download(url: string, request: PackageSpec): Promise<DownloadedPackage & { source: string; ref: string; registry: string }> {
    const registry = url.replace(/\/+$/, '');
    const { sources, publishers } = await this.read();
    if (!sources.some((source) => source.url === registry)) {
      throw new RpcError(Code.FAILED_PRECONDITION, `${registry} isn't a package registry yet: add it under Package registries in Settings' Widgets section first`);
    }
    try {
      const downloaded = await downloadPackage(request, {
        registry, ...(this.fetch && { fetch: this.fetch }), check: { publishers, ...(this.trustedRoot && { trustedRoot: this.trustedRoot }) },
      });
      return { ...downloaded, source: `${new URL(registry).host}/${downloaded.name}`, ref: npmRef(downloaded), registry };
    } catch (err) {
      if (err instanceof NpmRegistryError) {
        throw new RpcError(CODES[err.reason], err.message);
      }
      throw err;
    }
  }

  private serially<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  // The sources and publishers kept, or none
  private async read(): Promise<{ sources: PackageSource[]; publishers: AllowedPublisher[] }> {
    try {
      const { object } = await this.store.get(PACKAGE_SOURCES.type, PACKAGE_SOURCES.id);
      return { sources: storedSources(object), publishers: storedPublishers(object) };
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        return { sources: [], publishers: [] };
      }
      throw err;
    }
  }

  // The sources and publishers written, or their object deleted once there's neither, so a workspace
  // whose user never added one has none
  private async save(sources: PackageSource[], publishers: AllowedPublisher[]): Promise<void> {
    if (sources.length === 0 && publishers.length === 0) {
      await this.store.delete(PACKAGE_SOURCES.type, PACKAGE_SOURCES.id);
      return;
    }
    await this.store.save({ type: PACKAGE_SOURCES.type, id: PACKAGE_SOURCES.id, object: sourcesObject(sources, publishers) });
  }
}

/** The object the sources and publishers are kept in, a google.protobuf.Struct in the gateway's JSON. */
const sourcesObject = (sources: readonly PackageSource[], publishers: readonly AllowedPublisher[] = []): JsonObject => ({
  '@type': PACKAGE_SOURCES.type,
  sources: sources.map(({ kind, url, added }) => ({ kind, url, added })),
  ...(publishers.length > 0 && { publishers: publishers.map(({ channel, publisher, added }) => ({ channel, publisher, added })) }),
});

/** The sources their object holds. Throws INVALID_ARGUMENT for one that doesn't hold them. */
function storedSources(object: JsonValue | null): PackageSource[] {
  const sources = isObject(object) ? object.sources ?? [] : undefined;
  if (!Array.isArray(sources)) {
    throw invalid();
  }
  return sources.map((source) => {
    if (!isObject(source)) {
      throw invalid();
    }
    const { kind, url, added } = source;
    if (kind !== 'npm' || typeof url !== 'string' || typeof added !== 'string') {
      throw invalid();
    }
    return { kind, url, added };
  });
}

/** The publishers their object holds: none when it has no `publishers`. Throws INVALID_ARGUMENT for one that doesn't hold them. */
function storedPublishers(object: JsonValue | null): AllowedPublisher[] {
  const publishers = isObject(object) ? object.publishers ?? [] : undefined;
  if (!Array.isArray(publishers)) {
    throw invalid();
  }
  return publishers.map((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw invalid();
    }
    const { channel, publisher, added } = entry;
    if (channel !== 'npm' || typeof publisher !== 'string' || !isPublisher(publisher) || typeof added !== 'string') {
      throw invalid();
    }
    return { channel, publisher, added };
  });
}

// How each of the download's failures is answered
const CODES: Record<NpmRegistryError['reason'], number> = {
  invalid: Code.INVALID_ARGUMENT,
  missing: Code.NOT_FOUND,
  refused: Code.FAILED_PRECONDITION,
  unavailable: Code.UNAVAILABLE,
};

const invalid = () =>
  new RpcError(Code.INVALID_ARGUMENT, `${PACKAGE_SOURCES.id} must hold {"sources": [{"kind": "npm", "url", "added"}], "publishers": [{"channel": "npm", "publisher", "added"}]}`);
