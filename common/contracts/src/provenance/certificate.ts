// An X.509 certificate in DER (RFC 5280 §4.1), as far as the checks of a package's provenance read
// it: the signed part, its signature and the signature's hash, the issuer's and subject's names
// as their DER, which a chain compares byte for byte, the validity, the SubjectPublicKeyInfo,
// whether basic constraints make it a certificate authority, and every extension by its OBJECT
// IDENTIFIER. Only ECDSA signatures with SHA-256 or SHA-384 are read, as Fulcio's are.

import { children, oid, readDer, time } from './der.ts';
import { invalid } from './errors.ts';
import type { Hash } from './signature.ts';

const BASIC_CONSTRAINTS = '2.5.29.19';

export interface Certificate {
  tbs: Uint8Array;
  signature: Uint8Array;
  signatureHash: Hash;
  issuer: Uint8Array;
  subject: Uint8Array;
  notBefore: Date;
  notAfter: Date;
  publicKey: Uint8Array;
  isAuthority: boolean;
  extensions: Map<string, { critical: boolean; value: Uint8Array }>;
}

const SIGNATURE_HASHES: Record<string, Hash> = { '1.2.840.10045.4.3.2': 'SHA-256', '1.2.840.10045.4.3.3': 'SHA-384' };

/** A DER certificate's parts this reads (RFC 5280 §4.1). */
export function parseCertificate(der: Uint8Array, what: string): Certificate {
  try {
    const [tbsNode, algorithm, signature] = children(readDer(der, 0));
    const tbs = children(tbsNode!);
    // The version, [0], is there in a v3 certificate
    const at = tbs[0]!.tag === 0xa0 ? 1 : 0;
    const [, , issuer, validity, subject, publicKey] = tbs.slice(at);
    const [notBefore, notAfter] = children(validity!);
    const extensions = new Map<string, { critical: boolean; value: Uint8Array }>();
    for (const node of tbs.slice(at + 6)) {
      if (node.tag !== 0xa3) continue;
      for (const extension of children(children(node)[0]!)) {
        const parts = children(extension);
        const critical = parts.length === 3 && parts[1]!.value[0] !== 0;
        extensions.set(oid(parts[0]!.value), { critical, value: parts[parts.length - 1]!.value });
      }
    }
    const signatureHash = SIGNATURE_HASHES[oid(children(algorithm!)[0]!.value)];
    if (signatureHash === undefined) {
      throw new Error('its signature algorithm isn’t ECDSA with SHA-256 or SHA-384');
    }
    const constraints = extensions.get(BASIC_CONSTRAINTS)?.value;
    const isAuthority = constraints !== undefined && children(readDer(constraints, 0)).some((node) => node.tag === 0x01 && node.value[0] !== 0);
    return {
      tbs: tbsNode!.whole,
      // A BIT STRING's first byte counts its unused bits, none here
      signature: signature!.value.subarray(1),
      signatureHash,
      issuer: issuer!.whole,
      subject: subject!.whole,
      notBefore: time(notBefore!),
      notAfter: time(notAfter!),
      publicKey: publicKey!.whole,
      isAuthority,
      extensions,
    };
  } catch (err) {
    throw invalid(`${what} isn't a certificate the app reads: ${err instanceof Error ? err.message : String(err)}`);
  }
}
