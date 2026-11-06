// The build's identity that the signing certificate names: Fulcio puts the source repository,
// its commit, the workflow that built it and the identity's issuer in extensions of its own. A
// package's provenance is accepted only from a repository on GitHub or GitLab that was public
// when it was built, so that anyone can read the commit it names.

import { readDer } from './der.ts';
import { invalid } from './errors.ts';
import type { Certificate } from './certificate.ts';
import type { Provenance } from '../provenance.ts';

const UTF8_STRING = 0x0c;
// Fulcio's extensions (https://github.com/sigstore/fulcio/blob/main/docs/oid-info.md), each a DER UTF8String
const ISSUER = '1.3.6.1.4.1.57264.1.8';
const BUILD_SIGNER_URI = '1.3.6.1.4.1.57264.1.9';
const SOURCE_REPOSITORY_URI = '1.3.6.1.4.1.57264.1.12';
const SOURCE_REPOSITORY_DIGEST = '1.3.6.1.4.1.57264.1.13';
const SOURCE_REPOSITORY_VISIBILITY = '1.3.6.1.4.1.57264.1.22';

/** The repository, commit, workflow and issuer that Fulcio's extensions name, from a public repo on GitHub or GitLab. */
export function identity(certificate: Certificate, what: string): Pick<Provenance, 'repository' | 'commit' | 'workflow' | 'issuer'> {
  const read = (oid: string) => {
    const value = certificate.extensions.get(oid)?.value;
    if (value === undefined) return undefined;
    const node = readDer(value, 0);
    return node.tag === UTF8_STRING ? new TextDecoder().decode(node.value) : undefined;
  };
  const repository = read(SOURCE_REPOSITORY_URI);
  const commit = read(SOURCE_REPOSITORY_DIGEST);
  const issuer = read(ISSUER);
  const visibility = read(SOURCE_REPOSITORY_VISIBILITY);
  if (repository === undefined || commit === undefined || issuer === undefined) {
    throw invalid(`${what}'s signing certificate doesn't name the repository and commit it was built from`);
  }
  if (!/^https:\/\/(github\.com|gitlab\.com)\/[^/]+(\/[^/]+)+$/.test(repository)) {
    throw invalid(`${what} was built from ${repository}, which isn't a repository on GitHub or GitLab`);
  }
  if (visibility !== undefined && visibility !== 'public') {
    throw invalid(`${what} was built from ${repository}, which was ${visibility} then, not public`);
  }
  const workflow = read(BUILD_SIGNER_URI);
  return { repository, commit, issuer, ...(workflow !== undefined && { workflow }) };
}
