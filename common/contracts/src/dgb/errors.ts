// Why a dagboard file can't be read or written: the one error the reader, the writer and the git
// references throw for a file, with whether the file is in a newer format.

/** Why a file can't be read or written. */
export class DgbError extends Error {
  /** `newer` when the file is in a format newer than this one, `invalid` otherwise. */
  readonly reason: 'newer' | 'invalid';

  constructor(reason: 'newer' | 'invalid', message: string) {
    super(message);
    this.name = 'DgbError';
    this.reason = reason;
  }
}
