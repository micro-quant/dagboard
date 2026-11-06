// The Sigstore bundle of npm's provenance attestation, read into the parts the checks take: the
// signing certificate, as DER, the DSSE envelope, with its one signature, and the transparency
// log's one entry, with its signed entry timestamp and, when the bundle has one, its inclusion
// proof and checkpoint. Bundles 0.1 to 0.3 are read; a newer one, one signed with a key rather
// than a certificate, or a log entry without a signed entry timestamp is unsupported. Nothing
// here is verified yet: the checks do that.

import { fromBase64 } from './bytes.ts';
import { invalid, unsupported } from './errors.ts';
import { field, integer, isObject, text } from './json.ts';

export interface Envelope {
  payloadType: string;
  payload: Uint8Array;
  signature: Uint8Array;
}

export interface InclusionProof {
  logIndex: number;
  treeSize: number;
  rootHash: Uint8Array;
  hashes: Uint8Array[];
  checkpoint: string;
}

export interface TlogEntry {
  logIndex: number;
  logId: Uint8Array;
  kind: string;
  version: string;
  integratedTime: number;
  signedEntryTimestamp: Uint8Array;
  inclusionProof?: InclusionProof;
  body: Uint8Array;
}

export interface Bundle {
  certificate: Uint8Array;
  envelope: Envelope;
  tlogEntry: TlogEntry;
}

/** A Sigstore bundle, 0.1 to 0.3, of a DSSE envelope signed with a certificate, in one log. */
export function readBundle(bundle: unknown, what: string): Bundle {
  const mediaType = field(bundle, 'mediaType', what);
  if (typeof mediaType !== 'string' || !/^application\/vnd\.dev\.sigstore\.bundle(\.v0\.[1-3]\+json|\+json;version=0\.[1-3])$/.test(mediaType)) {
    throw unsupported(`${what}'s attestation is a ${JSON.stringify(mediaType)}, not a Sigstore bundle the app reads`);
  }
  const material = field(bundle, 'verificationMaterial', what);
  const chain = isObject(material) && isObject(material.x509CertificateChain) ? material.x509CertificateChain.certificates : undefined;
  const leaf = isObject(material) && isObject(material.certificate) ? material.certificate : Array.isArray(chain) ? chain[0] : undefined;
  if (!isObject(leaf) || typeof leaf.rawBytes !== 'string') {
    throw unsupported(`${what}'s attestation isn't signed with a certificate`);
  }
  const entries = field(material, 'tlogEntries', what);
  if (!Array.isArray(entries) || entries.length !== 1) {
    throw invalid(`${what}'s attestation must have one transparency log entry`);
  }
  const envelope = field(bundle, 'dsseEnvelope', what);
  const signatures = field(envelope, 'signatures', what);
  if (!Array.isArray(signatures) || signatures.length !== 1 || !isObject(signatures[0])) {
    throw invalid(`${what}'s attestation must have one signature`);
  }
  return {
    certificate: fromBase64(leaf.rawBytes, what),
    envelope: {
      payloadType: text(field(envelope, 'payloadType', what), what),
      payload: fromBase64(field(envelope, 'payload', what), what),
      signature: fromBase64(signatures[0].sig, what),
    },
    tlogEntry: readEntry(entries[0], what),
  };
}

function readEntry(entry: unknown, what: string): TlogEntry {
  const kindVersion = field(entry, 'kindVersion', what);
  const promise = isObject(entry) ? entry.inclusionPromise : undefined;
  if (!isObject(promise)) {
    throw unsupported(`${what}'s log entry has no signed entry timestamp, which the app needs for when it was signed`);
  }
  const proof = isObject(entry) ? entry.inclusionProof : undefined;
  return {
    logIndex: integer(field(entry, 'logIndex', what), what),
    logId: fromBase64(field(field(entry, 'logId', what), 'keyId', what), what),
    kind: text(field(kindVersion, 'kind', what), what),
    version: text(field(kindVersion, 'version', what), what),
    integratedTime: integer(field(entry, 'integratedTime', what), what),
    signedEntryTimestamp: fromBase64(promise.signedEntryTimestamp, what),
    inclusionProof: isObject(proof)
      ? {
          logIndex: integer(proof.logIndex, what),
          treeSize: integer(proof.treeSize, what),
          rootHash: fromBase64(proof.rootHash, what),
          hashes: (Array.isArray(proof.hashes) ? proof.hashes : []).map((hash: unknown) => fromBase64(hash, what)),
          checkpoint: text(field(proof.checkpoint, 'envelope', what), what),
        }
      : undefined,
    body: fromBase64(field(entry, 'canonicalizedBody', what), what),
  };
}
