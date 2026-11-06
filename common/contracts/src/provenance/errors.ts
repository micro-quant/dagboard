// The error every check of a package's provenance throws, with its reason: `invalid` for an
// attestation that fails a check, `unsupported` for one in a form the app doesn't read yet.
// provenance.ts re-exports the class.

/** Why a package's provenance isn't accepted. */
export class ProvenanceError extends Error {
  /**
   * `missing` for a version with no provenance attestation, `invalid` for one that fails a check,
   * and `unsupported` for one in a form the app doesn't read yet.
   */
  readonly reason: 'missing' | 'invalid' | 'unsupported';

  constructor(reason: 'missing' | 'invalid' | 'unsupported', message: string) {
    super(message);
    this.name = 'ProvenanceError';
    this.reason = reason;
  }
}

export const invalid = (message: string) => new ProvenanceError('invalid', message);

export const unsupported = (message: string) => new ProvenanceError('unsupported', message);
