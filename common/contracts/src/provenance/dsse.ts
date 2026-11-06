// The DSSE envelope's signature: the signing certificate's key signs the envelope's
// pre-authentication encoding, `DSSEv1 <type's length> <type> <payload's length> <payload>`, with
// the lengths in bytes, so that a payload can't be passed off as one of another type.

import { concat, utf8 } from './bytes.ts';
import type { Envelope } from './bundle.ts';
import type { Certificate } from './certificate.ts';
import { invalid } from './errors.ts';
import { verify } from './signature.ts';

/** The envelope is signed by the certificate's key. */
export async function verifyEnvelope(envelope: Envelope, certificate: Certificate, what: string): Promise<void> {
  if (!(await verify(certificate.publicKey, envelope.signature, pae(envelope.payloadType, envelope.payload)))) {
    throw invalid(`${what}'s attestation isn't signed by its certificate's key`);
  }
}

/** DSSE's pre-authentication encoding of a payload and its type. */
export function pae(type: string, payload: Uint8Array): Uint8Array {
  const typeBytes = utf8(type);
  return concat(utf8(`DSSEv1 ${typeBytes.length} `), typeBytes, utf8(` ${payload.length} `), payload);
}
