// Downloading a widget package from an npm registry: npm's public one,
// registry.npmjs.org, which answers any origin's CORS requests, so the single-user app reads it in
// the browser with no proxy, once the user adds it as a source. A package is asked for by its
// name, at an exact version or at its `latest` tag. The registry's document for that version names
// the tarball, which must be the registry's own, and its integrity hash, a SHA-512 in Subresource
// Integrity's form, which the download checks before anything reads the file. The app then installs
// the file as it does one the user picks: read, checked and pinned by its SHA-256
// (widget-packages.ts, which reads the name and version the user asks for, parsePackageSpec). Both
// editions can download with it.
//
// It takes two requests: the version's document, a few KB, and the tarball, up to
// MAX_PACKAGE_BYTES, which is dropped as soon as it has more.
//
// With a channel check, a package comes only from a reputable channel: its scope
// or one of its version's maintainers must be a publisher the user or the org allows, and the
// version must have a provenance attestation that provenance.ts verifies, which names the public
// repo and commit it was built from. Both are checked, from the version's document and a third
// request, for its attestations on the registry, before the tarball is asked for, and a package
// that fails either is refused, saying which. For an org's own registry, which may serve no
// attestations, the check can verify provenance only where the registry serves it.

import { ProvenanceError, verifyNpmProvenance, type TrustedRoot } from './provenance.ts';
import {
  allowedPublisher, isExactVersion, isPackageName, MAX_PACKAGE_BYTES, NPM_REGISTRY, type AllowedPublisher, type PackageProvenance, type PackageSpec,
} from './widget-packages.ts';

/** Reads a URL, as the global fetch does. */
export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

/** A package downloaded, its integrity checked: its name and version, the tarball's URL, and its bytes. */
export interface DownloadedPackage {
  name: string;
  version: string;
  tarball: string;
  file: Uint8Array;
  /** The tarball's SHA-512, in base64, as the registry's integrity hash gives it. */
  sha512: string;
  /** With a channel check: where its verified provenance says it was built. None for one `when-attested` allowed without any. */
  provenance?: PackageProvenance;
  /** With a channel check: the allowed publisher that allowed it. */
  publisher?: AllowedPublisher;
  /**
   * With `attestations`: the registry's answer for the version's attestations, which
   * verifyNpmProvenance reads, or undefined where it serves none.
   */
  attestations?: unknown;
}

/** Why a package couldn't be downloaded. */
export class NpmRegistryError extends Error {
  /**
   * `invalid` for a name or version npm doesn't spell so, `missing` for a package or version the
   * registry hasn't, `refused` for a tarball that isn't the registry's, is too large, or isn't the
   * one its integrity hash names, and `unavailable` for a registry that can't be reached or fails.
   */
  readonly reason: 'invalid' | 'missing' | 'refused' | 'unavailable';

  constructor(reason: 'invalid' | 'missing' | 'refused' | 'unavailable', message: string) {
    super(message);
    this.name = 'NpmRegistryError';
    this.reason = reason;
  }
}

export interface DownloadOptions {
  /** Default: the global fetch. */
  fetch?: Fetch;
  /** The registry's URL, with no trailing `/`. Default: npm's public registry, NPM_REGISTRY. */
  registry?: string;
  /**
   * The channel check: with it, a package downloads only from an allowed publisher and with valid
   * provenance. Without it, neither is checked, as in single-user's Install from npm while it's
   * hidden.
   */
  check?: ChannelCheck;
  /**
   * Whether the version's attestations are read too, for a caller that verifies its provenance
   * itself, such as studio for an extensions catalogue's npm package.
   */
  attestations?: boolean;
}

/** What the channel check allows. */
export interface ChannelCheck {
  /** The publishers packages may come from: the package's scope, or one of its version's maintainers, must be one. */
  publishers: readonly AllowedPublisher[];
  /** The trusted root its provenance is verified against. Default: Sigstore's public-good instance's (provenance.ts). */
  trustedRoot?: TrustedRoot;
  /**
   * Whether a version with no provenance attestation is refused: `required`, the default, as for
   * npm's public registry; or `when-attested`, for an org's own registry, which
   * verifies a provenance attestation the registry serves, and allows a version it serves none for.
   */
  provenance?: 'required' | 'when-attested';
}

/**
 * Downloads the package `name` at `version`, or its latest, from the registry, and checks the
 * tarball against the registry's SHA-512. Rejects with an NpmRegistryError.
 *
 * In turn: the name and version are checked before anything is asked; the version's document
 * names the tarball and its SHA-512; the channel check, where there is one, and the attestations,
 * where they're asked for, are read from the registry before the tarball; and the tarball is
 * downloaded and checked against the SHA-512.
 */
export async function downloadPackage(
  { name, version }: PackageSpec,
  { fetch = (url, init) => globalThis.fetch(url, init), registry = NPM_REGISTRY, check, attestations: withAttestations = false }: DownloadOptions = {},
): Promise<DownloadedPackage> {
  checkSpec(name, version);
  const host = new URL(registry).host;
  const { document, found } = await readVersion(fetch, registry, host, name, version);
  const what = `${name}@${found}`;
  const { tarball, sha512 } = tarballOf(document, registry, host, what);
  const checked = check === undefined ? {} : await checkChannel(document, { name, version: found, sha512 }, check, fetch, registry);
  const attested = withAttestations ? { attestations: await attestations(document, what, fetch, registry) } : {};
  const file = await downloadTarball(fetch, tarball, host, what, sha512);
  return { name, version: found, tarball, file, sha512, ...checked, ...attested };
}

// Refuses a name or version npm doesn't spell so, before anything is asked of the registry
function checkSpec(name: string, version: string | undefined): void {
  if (!isPackageName(name)) {
    throw new NpmRegistryError('invalid', `${JSON.stringify(name)} isn't a package's name, such as @acme/candlestick`);
  }
  if (version !== undefined && !isExactVersion(version)) {
    throw new NpmRegistryError('invalid', `${JSON.stringify(version)} isn't an exact version, such as 1.2.0`);
  }
}

// The document of the version asked for, or of the `latest` tag's, with the version it's of,
// once it's checked to be that package's and, where one was asked for, that version's
async function readVersion(
  fetch: Fetch, registry: string, host: string, name: string, version: string | undefined,
): Promise<{ document: VersionDocument; found: string }> {
  const asked = version === undefined ? name : `${name}@${version}`;
  const response = await get(fetch, `${registry}/${name}/${encodeURIComponent(version ?? 'latest')}`, host, { Accept: 'application/json' });
  if (response.status === 404) {
    throw new NpmRegistryError('missing', `${host} has no package ${asked}`);
  }
  const document = (await body(host, () => response.json())) as VersionDocument;
  const found = document.version;
  if (document.name !== name || typeof found !== 'string' || (version !== undefined && found !== version)) {
    throw new NpmRegistryError('unavailable', `${host} answered another package than ${asked}`);
  }
  return { document, found };
}

// The tarball's URL, which must be on the registry, and its SHA-512 in base64, from the
// document's integrity hashes, which may list other hashes too
function tarballOf(document: VersionDocument, registry: string, host: string, what: string): { tarball: string; sha512: string } {
  const { tarball, integrity } = document.dist ?? {};
  if (typeof tarball !== 'string' || !tarball.startsWith(`${registry}/`)) {
    throw new NpmRegistryError('refused', `${what}'s tarball isn't on ${host}, so the app doesn't download it`);
  }
  const sha512 = typeof integrity === 'string' ? integrity.split(/\s+/).find((hash) => hash.startsWith('sha512-'))?.slice('sha512-'.length) : undefined;
  if (sha512 === undefined) {
    throw new NpmRegistryError('refused', `${host} gives no SHA-512 for ${what}'s tarball, so the app can't check it`);
  }
  return { tarball, sha512 };
}

// The tarball's bytes, refused when there are more than a package may have or when they aren't
// the ones its SHA-512 names
async function downloadTarball(fetch: Fetch, tarball: string, host: string, what: string, sha512: string): Promise<Uint8Array> {
  const download = await get(fetch, tarball, host);
  if (download.status === 404) {
    throw new NpmRegistryError('missing', `${host} has no tarball for ${what}`);
  }
  const file = await body(host, () => read(download));
  if (file === undefined) {
    throw new NpmRegistryError('refused', `${what}'s tarball has more than the ${MAX_PACKAGE_BYTES} bytes a package may have`);
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', file as Uint8Array<ArrayBuffer>));
  if (base64(digest) !== sha512) {
    throw new NpmRegistryError('refused', `${what}'s tarball isn't the one ${host}'s SHA-512 names, so the app doesn't install it`);
  }
  return file;
}

/** The parts of a version's document the download reads. */
interface VersionDocument {
  name?: unknown;
  version?: unknown;
  maintainers?: unknown;
  dist?: { tarball?: unknown; integrity?: unknown; attestations?: { url?: unknown } };
}

/**
 * The publisher that allows the package and its verified provenance, if any, or an NpmRegistryError,
 * `refused`, that says which of the two it lacks, or both.
 */
async function checkChannel(
  document: VersionDocument, pkg: { name: string; version: string; sha512: string }, { publishers, trustedRoot, provenance: needed = 'required' }: ChannelCheck, fetch: Fetch, registry: string,
): Promise<Pick<DownloadedPackage, 'provenance' | 'publisher'>> {
  const what = `${pkg.name}@${pkg.version}`;
  const maintainers = Array.isArray(document.maintainers)
    ? document.maintainers.flatMap((maintainer: unknown) => {
        const name = typeof maintainer === 'object' && maintainer !== null ? (maintainer as { name?: unknown }).name : undefined;
        return typeof name === 'string' ? [name] : [];
      })
    : [];
  const publisher = allowedPublisher(publishers, { name: pkg.name, maintainers });
  const problems: string[] = [];
  if (publisher === undefined) {
    const scope = /^(@[^/]+)\//.exec(pkg.name)?.[1];
    const choices = [...(scope === undefined ? [] : [`its scope, ${scope}`]), ...(maintainers.length === 0 ? [] : [`a maintainer, ${maintainers.join(' or ')}`])];
    problems.push(`${what} isn't from a publisher you allow${choices.length === 0 ? '' : `: allow ${choices.join(', or ')}`}`);
  }
  let provenance: PackageProvenance | undefined;
  try {
    const { repository, commit, workflow } = await verifyNpmProvenance(pkg, await attestations(document, what, fetch, registry), { ...(trustedRoot && { trustedRoot }) });
    provenance = { repository, commit, ...(workflow !== undefined && { workflow }) };
  } catch (err) {
    if (!(err instanceof ProvenanceError)) throw err;
    if (err.reason !== 'missing' || needed === 'required') problems.push(err.message);
  }
  if (problems.length > 0) {
    throw new NpmRegistryError('refused', problems.join('; '));
  }
  return { provenance, publisher };
}

/** The version's attestations, which its document names on the registry, or undefined for none. */
async function attestations(document: VersionDocument, what: string, fetch: Fetch, registry: string): Promise<unknown> {
  const host = new URL(registry).host;
  const url = document.dist?.attestations?.url;
  if (url === undefined) {
    return undefined;
  }
  if (typeof url !== 'string' || !url.startsWith(`${registry}/`)) {
    throw new NpmRegistryError('refused', `${what}'s attestations aren't on ${host}, so the app doesn't read them`);
  }
  const response = await get(fetch, url, host, { Accept: 'application/json' });
  return response.status === 404 ? undefined : body(host, () => response.json());
}

// The answer, a 404 included, or why there's none
async function get(fetch: Fetch, url: string, host: string, headers?: Record<string, string>): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, headers === undefined ? undefined : { headers });
  } catch (err) {
    throw unreachable(host, err);
  }
  if (!response.ok && response.status !== 404) {
    throw new NpmRegistryError('unavailable', `${host} answered ${response.status} ${response.statusText}`.trimEnd());
  }
  return response;
}

// An answer's body, or why it couldn't be read
async function body<T>(host: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    throw unreachable(host, err);
  }
}

const unreachable = (host: string, err: unknown) =>
  new NpmRegistryError('unavailable', `The app couldn't reach ${host}: ${err instanceof Error ? err.message : String(err)}`);

// The tarball's bytes, read until they're more than a package may have, when it's dropped
async function read(response: Response): Promise<Uint8Array | undefined> {
  if (Number(response.headers.get('Content-Length')) > MAX_PACKAGE_BYTES) {
    await response.body?.cancel();
    return undefined;
  }
  if (response.body === null) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > MAX_PACKAGE_BYTES ? undefined : bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    size += chunk.value.length;
    if (size > MAX_PACKAGE_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(size);
  chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0);
  return bytes;
}

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
