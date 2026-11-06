// A package's provenance: a package from a reputable channel needs an
// attestation that links it to the public repo and commit it was built from. For npm, that's the
// version's SLSA provenance, which npm keeps as a Sigstore bundle beside the package. This verifies
// one offline, in a browser or in Node, with WebCrypto only, against the public-good instance's
// trusted root, bundled here (provenance/sigstore-trusted-root.json, the `trusted_root.json` target
// of Sigstore's TUF repository as @sigstore/tuf 5.0.0 seeds it, Apache-2.0), so no request leaves
// for Sigstore's own hosts:
//
// - the signing certificate chains to a Fulcio certificate authority of the trusted root, and was
//   valid when the transparency log took the entry;
// - the DSSE envelope's signature is the certificate's key's;
// - the transparency log's entry is for that envelope, its signed entry timestamp is the log's, and
//   its inclusion proof, when the bundle has one, reaches a checkpoint the log signed;
// - the in-toto statement names the package's version and the tarball's SHA-512;
// - the certificate names a public repository on GitHub or GitLab, and its commit.
//
// It answers that repository and commit, or throws a ProvenanceError that says which check failed.
// Logs whose entries the log doesn't sign with a timestamp, such as Rekor v2's, aren't read yet. The
// certificate's signed certificate timestamps aren't checked: its chain and the transparency log's
// entry vouch for it.
//
// Each part is a module of src/provenance/, which says how it checks: the bundle's reading, the
// certificate and its DER, the chain, the DSSE signature, the log's entry, checkpoint and inclusion
// proof, the statement and the build's identity. This calls them in turn.

import { readBundle } from './provenance/bundle.ts';
import { sha256, toHex } from './provenance/bytes.ts';
import { parseCertificate } from './provenance/certificate.ts';
import { verifyChain } from './provenance/chain.ts';
import { verifyEnvelope } from './provenance/dsse.ts';
import { invalid, ProvenanceError } from './provenance/errors.ts';
import { identity } from './provenance/identity.ts';
import { verifyInclusion } from './provenance/inclusion-proof.ts';
import { field, isObject } from './provenance/json.ts';
import { trustedLog, verifyEntryBody, verifySignedEntryTimestamp } from './provenance/log.ts';
import { SLSA_PROVENANCE, verifyStatement } from './provenance/statement.ts';
import { SIGSTORE_TRUSTED_ROOT, type TrustedRoot } from './provenance/trusted-root.ts';

export { ProvenanceError, SIGSTORE_TRUSTED_ROOT, type TrustedRoot };

/** What a verified attestation says of where the package was built. */
export interface Provenance {
  /** The source repository, such as `https://github.com/acme/candlestick`. */
  repository: string;
  /** The commit it was built from, as its full hash. */
  commit: string;
  /** The workflow that built it, with its ref, such as `https://github.com/acme/candlestick/.github/workflows/release.yml@refs/tags/v1.2.0`. */
  workflow?: string;
  /** Who vouched for the build's identity, such as `https://token.actions.githubusercontent.com`. */
  issuer: string;
  /** When the transparency log took the attestation, in RFC 3339. */
  signed: string;
  /** The entry's index in the transparency log. */
  logIndex: string;
  /**
   * The SHA-256 of the attestation's signed statement, its DSSE payload, in lower-case hex: what an
   * extensions catalogue pins of a version's provenance.
   */
  attestation: string;
}

export interface VerifyOptions {
  /** Default: SIGSTORE_TRUSTED_ROOT. */
  trustedRoot?: TrustedRoot;
}

/**
 * Verifies the provenance of npm's package `name` at `version`, whose tarball has the SHA-512
 * `sha512`, in base64 as npm's integrity hashes give it, from `attestations`, npm's answer for the
 * version (`/-/npm/v1/attestations/<name>@<version>`). Undefined for a version npm has none for.
 * Resolves with where it was built, or rejects with a ProvenanceError.
 */
export async function verifyNpmProvenance(
  { name, version, sha512 }: { name: string; version: string; sha512: string },
  attestations: unknown,
  { trustedRoot = SIGSTORE_TRUSTED_ROOT }: VerifyOptions = {},
): Promise<Provenance> {
  const what = `${name}@${version}`;
  const list = attestations === undefined ? [] : field(attestations, 'attestations', what);
  if (!Array.isArray(list)) {
    throw invalid(`npm's attestations of ${what} aren't a list`);
  }
  const attestation = list.find((it: unknown) => isObject(it) && SLSA_PROVENANCE.includes(it.predicateType as string));
  if (attestation === undefined) {
    throw new ProvenanceError('missing', `${what} has no provenance attestation, which links a package to the repo and commit it was built from`);
  }
  const bundle = readBundle(field(attestation, 'bundle', what), what);
  const certificate = parseCertificate(bundle.certificate, `${what}'s signing certificate`);
  const entry = bundle.tlogEntry;
  const log = trustedLog(trustedRoot, entry.logId, entry.integratedTime, what);

  // The log vouches for the entry, and for when it took it
  await verifySignedEntryTimestamp(entry, log, what);
  if (entry.inclusionProof !== undefined) {
    await verifyInclusion(entry, log, what);
  }
  // The certificate was a Fulcio CA's, and valid then
  await verifyChain(certificate, trustedRoot, entry.integratedTime, what);
  // The envelope is the certificate's key's, and the entry the envelope's
  const envelope = bundle.envelope;
  await verifyEnvelope(envelope, certificate, what);
  await verifyEntryBody(entry, envelope, bundle.certificate, what);
  // The statement names this tarball
  verifyStatement(envelope, name, version, sha512, what);
  return {
    ...identity(certificate, what),
    signed: new Date(entry.integratedTime * 1000).toISOString(),
    logIndex: String(entry.logIndex),
    attestation: toHex(await sha256(envelope.payload)),
  };
}
