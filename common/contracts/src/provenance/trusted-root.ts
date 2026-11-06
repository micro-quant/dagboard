// The trusted root that a package's provenance is verified against, in Sigstore's
// `trustedroot+json` format: its transparency logs' keys and its certificate authorities'
// chains, each valid for a time. The default is Sigstore's public-good instance's, bundled in
// provenance/sigstore-trusted-root.json: the `trusted_root.json` target of Sigstore's TUF
// repository, as @sigstore/tuf 5.0.0 seeds it (Apache-2.0), so verifying asks Sigstore's own
// hosts nothing.

import TRUSTED_ROOT from '../../provenance/sigstore-trusted-root.json' with { type: 'json' };

/** The trusted root's parts this reads, in Sigstore's `trustedroot+json` format. */
export interface TrustedRoot {
  tlogs: { baseUrl: string; publicKey: { rawBytes: string; keyDetails: string; validFor: ValidFor }; logId: { keyId: string } }[];
  certificateAuthorities: { uri: string; certChain: { certificates: { rawBytes: string }[] }; validFor: ValidFor }[];
}

interface ValidFor {
  start: string;
  end?: string;
}

/** Sigstore's public-good instance's trusted root, which the app trusts by default. */
export const SIGSTORE_TRUSTED_ROOT: TrustedRoot = TRUSTED_ROOT;

/** Whether `at`, in seconds since the epoch, is in the time a key or a certificate authority is valid for. */
export const within = ({ start, end }: ValidFor, at: number) => at * 1000 >= Date.parse(start) && (end === undefined || at * 1000 <= Date.parse(end));
