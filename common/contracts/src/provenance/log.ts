// The transparency log's entry: the trusted root must have the log that took it, by its key's id,
// with an ECDSA P-256 key valid when it took it; the log's signed entry timestamp, its signature
// over the entry's body, index, log id and time as canonical JSON, must verify with that key, so
// the log vouches for when the entry was signed; and the entry's body must be for this
// attestation: the DSSE payload's SHA-256, and its one signature with the signing certificate, in
// a `dsse` 0.0.1 or an `intoto` 0.0.2 entry. The inclusion proof and its checkpoint are in
// inclusion-proof.ts and checkpoint.ts.

import { equal, fromBase64, fromPem, sha256, toBase64, toHex, utf8 } from './bytes.ts';
import type { Envelope, TlogEntry } from './bundle.ts';
import { invalid, unsupported } from './errors.ts';
import { field, isObject, json } from './json.ts';
import { verify } from './signature.ts';
import { within, type TrustedRoot } from './trusted-root.ts';

/** A transparency log of the trusted root: its key, a SubjectPublicKeyInfo, and its id, as the entry and the trusted root name it. */
export interface Log {
  key: Uint8Array;
  keyId: Uint8Array;
}

/** The trusted root's log that has the entry, valid when it took it. */
export function trustedLog(root: TrustedRoot, logId: Uint8Array, at: number, what: string): Log {
  const id = toBase64(logId);
  const log = root.tlogs.find((it) => it.logId.keyId === id);
  if (log === undefined) {
    throw invalid(`${what}'s attestation is in a transparency log the trusted root doesn't have`);
  }
  if (log.publicKey.keyDetails !== 'PKIX_ECDSA_P256_SHA_256') {
    throw unsupported(`${what}'s attestation is in ${log.baseUrl}, whose entries the app doesn't read yet`);
  }
  if (!within(log.publicKey.validFor, at)) {
    throw invalid(`${what}'s attestation is dated outside the time ${log.baseUrl}'s key is valid for`);
  }
  return { key: fromBase64(log.publicKey.rawBytes, what), keyId: logId };
}

/** The log's signature over the entry, its index and when it took it. */
export async function verifySignedEntryTimestamp(entry: TlogEntry, log: Log, what: string): Promise<void> {
  // Canonical JSON: the keys sorted, and no space
  const signed = JSON.stringify({
    body: toBase64(entry.body),
    integratedTime: entry.integratedTime,
    logID: toHex(entry.logId),
    logIndex: entry.logIndex,
  });
  if (!(await verify(log.key, entry.signedEntryTimestamp, utf8(signed)))) {
    throw invalid(`${what}'s transparency log entry isn't signed by the log`);
  }
}

/** The entry is the envelope's: its payload's hash, and its signature with the certificate. */
export async function verifyEntryBody(entry: TlogEntry, envelope: Envelope, certificate: Uint8Array, what: string): Promise<void> {
  const body = json(entry.body, what);
  const spec = field(body, 'spec', what);
  const payloadHash = toHex(await sha256(envelope.payload));
  const signature = toBase64(envelope.signature);
  const isCertificate = (pem: unknown) => typeof pem === 'string' && equal(fromPem(pem, what), certificate);
  let matches: boolean;
  if (entry.kind === 'dsse' && entry.version === '0.0.1') {
    const signatures = field(spec, 'signatures', what);
    matches =
      field(field(spec, 'payloadHash', what), 'value', what) === payloadHash &&
      Array.isArray(signatures) &&
      signatures.length === 1 &&
      isObject(signatures[0]) &&
      signatures[0].signature === signature &&
      isCertificate(signatures[0].verifier);
  } else if (entry.kind === 'intoto' && entry.version === '0.0.2') {
    const content = field(spec, 'content', what);
    const signatures = field(field(content, 'envelope', what), 'signatures', what);
    // The entry keeps the signature base64-encoded twice
    matches =
      field(field(content, 'payloadHash', what), 'value', what) === payloadHash &&
      Array.isArray(signatures) &&
      signatures.length === 1 &&
      isObject(signatures[0]) &&
      signatures[0].sig === toBase64(utf8(signature)) &&
      isCertificate(signatures[0].publicKey);
  } else {
    throw unsupported(`${what}'s log entry is a ${entry.kind} ${entry.version}, which the app doesn't read yet`);
  }
  if (!matches) {
    throw invalid(`${what}'s transparency log entry isn't for its attestation`);
  }
}
