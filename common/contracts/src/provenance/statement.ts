// The in-toto statement that the DSSE envelope signs: SLSA provenance, whose subjects name the
// package's version as a package URL, `pkg:npm/<name>@<version>` with a scope's `@` as `%40`,
// with the tarball's SHA-512 in hex, so the attestation is for this tarball and no other.

import { fromBase64, toHex } from './bytes.ts';
import type { Envelope } from './bundle.ts';
import { invalid } from './errors.ts';
import { field, isObject, json } from './json.ts';

/** The SLSA provenance predicates an npm attestation may have. */
export const SLSA_PROVENANCE = ['https://slsa.dev/provenance/v1', 'https://slsa.dev/provenance/v0.2'];

/** The in-toto statement names the package's version, as a package URL, with the tarball's SHA-512. */
export function verifyStatement(envelope: Envelope, name: string, version: string, sha512: string, what: string): void {
  if (envelope.payloadType !== 'application/vnd.in-toto+json') {
    throw invalid(`${what}'s attestation isn't an in-toto statement`);
  }
  const statement = json(envelope.payload, what);
  if (!SLSA_PROVENANCE.includes(field(statement, 'predicateType', what) as string)) {
    throw invalid(`${what}'s attestation isn't SLSA provenance`);
  }
  const subjects = field(statement, 'subject', what);
  const purl = `pkg:npm/${name.replace(/^@/, '%40')}@${version}`;
  const digest = toHex(fromBase64(sha512, what));
  const named = Array.isArray(subjects) && subjects.some((subject: unknown) => isObject(subject) && subject.name === purl && isObject(subject.digest) && subject.digest.sha512 === digest);
  if (!named) {
    throw invalid(`${what}'s attestation is for another package or tarball`);
  }
}
