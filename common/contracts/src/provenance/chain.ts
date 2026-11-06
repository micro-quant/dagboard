// The signing certificate's chain to a Fulcio certificate authority of the trusted root. The
// leaf must have been valid when the transparency log took the entry, which the log's signed
// entry timestamp vouches for, since Fulcio's certificates last minutes, and must be for code
// signing. Then some certificate authority valid at that time must chain it: each certificate in
// turn, the leaf, then the authority's from its intermediate up to its root, valid then, named
// by the next one as its issuer, a certificate authority past the leaf, and signed by the next
// one's key, the root by its own.

import { fromBase64, equal } from './bytes.ts';
import { parseCertificate, type Certificate } from './certificate.ts';
import { includesOid } from './der.ts';
import { invalid } from './errors.ts';
import { verify } from './signature.ts';
import { within, type TrustedRoot } from './trusted-root.ts';

const EXTENDED_KEY_USAGE = '2.5.29.37';
const CODE_SIGNING = '1.3.6.1.5.5.7.3.3';

/** The leaf, then each certificate authority's certificate up to the root, each signed by the next. */
export async function verifyChain(leaf: Certificate, root: TrustedRoot, at: number, what: string): Promise<void> {
  const time = at * 1000;
  if (time < leaf.notBefore.getTime() || time > leaf.notAfter.getTime()) {
    throw invalid(`${what}'s signing certificate wasn't valid when the log took the attestation`);
  }
  const usage = leaf.extensions.get(EXTENDED_KEY_USAGE);
  if (usage === undefined || !includesOid(usage.value, CODE_SIGNING)) {
    throw invalid(`${what}'s signing certificate isn't for code signing`);
  }
  for (const authority of root.certificateAuthorities) {
    if (!within(authority.validFor, at)) continue;
    const chain = authority.certChain.certificates.map(({ rawBytes }) => parseCertificate(fromBase64(rawBytes, what), `${authority.uri}'s certificate`));
    if (await chains([leaf, ...chain], time)) return;
  }
  throw invalid(`${what}'s signing certificate isn't from a certificate authority the trusted root has`);
}

async function chains(path: Certificate[], time: number): Promise<boolean> {
  for (let i = 0; i < path.length; i++) {
    const certificate = path[i]!;
    const issuer = path[i + 1] ?? certificate;
    if (time < certificate.notBefore.getTime() || time > certificate.notAfter.getTime()) return false;
    if (!equal(certificate.issuer, issuer.subject)) return false;
    if (i > 0 && !certificate.isAuthority) return false;
    if (!(await verify(issuer.publicKey, certificate.signature, certificate.tbs, certificate.signatureHash))) return false;
  }
  return true;
}
