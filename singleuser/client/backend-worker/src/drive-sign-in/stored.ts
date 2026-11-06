// The sign-ins as the window stores them, each under the key that the provider's id ends: in
// sessionStorage for this tab's session, and in localStorage too, so the other tabs and the next
// visit have it, unless the provider's `remember` is off. A tab reads the device's copy when its
// session has none, and keeps it for its session. With `remember` off, the device keeps no copy,
// and one it kept from before is taken away as it's read, while the tabs that have the sign-in
// keep it until their session ends.
//
// The storage is looked up at each use, so a browser that blocks the site's storage, which throws
// as it's read, keeps the sign-in for this page only, and the window still works without it.

import type { KeyStorage } from '../assistant-key.ts';
import { sessionOf, type Session } from './session.ts';

/** Where the sign-ins to the providers `P` are kept, and how they're read, written and forgotten. */
export class StoredSignIns<P extends string> {
  private readonly key: string;
  private readonly storage?: KeyStorage;
  private readonly remembers: (provider: P) => boolean;

  /**
   * `key` is the prefix of the storage keys, `storage` where they're kept, by default the window's
   * own, and `remembers` whether a provider's sign-in is kept on the device too.
   */
  constructor(key: string, storage: KeyStorage | undefined, remembers: (provider: P) => boolean) {
    this.key = key;
    this.storage = storage;
    this.remembers = remembers;
  }

  /** Whether a `storage` event for `key` is about the provider's sign-in: every one's where the site's data was cleared. */
  isAbout(key: string | null, drive: P): boolean {
    return key === null || key === this.key + drive;
  }

  /**
   * This tab's sign-in, or else the device's, which this tab then keeps for its session: none
   * where the provider's remember is off, which takes away a copy the device kept from before.
   */
  read(drive: P): Session | undefined {
    const storage = this.stores();
    try {
      const kept = storage?.session.getItem(this.key + drive) ?? null;
      const found = kept ?? this.onDeviceItem(drive);
      const session = found === null ? undefined : sessionOf(JSON.parse(found));
      if (kept === null && session !== undefined) {
        storage?.session.setItem(this.key + drive, found!);
      }
      return session;
    } catch {
      return undefined;
    }
  }

  /** The device's sign-in, which another tab may have renewed before this tab heard of it. */
  onDevice(drive: P): Session | undefined {
    try {
      const found = this.onDeviceItem(drive);
      return found === null ? undefined : sessionOf(JSON.parse(found));
    } catch {
      return undefined;
    }
  }

  /**
   * Keeps the sign-in, in this tab and, where the provider's remember is on, on the device, or
   * forgets it in both with undefined.
   */
  write(drive: P, session: Session | undefined): void {
    const storage = this.stores();
    try {
      if (session === undefined) {
        storage?.session.removeItem(this.key + drive);
        storage?.local.removeItem(this.key + drive);
      } else {
        storage?.session.setItem(this.key + drive, JSON.stringify(session));
        if (this.remembers(drive)) {
          storage?.local.setItem(this.key + drive, JSON.stringify(session));
        } else {
          storage?.local.removeItem(this.key + drive);
        }
      }
    } catch {
      // A browser that blocks the site's storage keeps the sign-in for this page only
    }
  }

  /**
   * Keeps for this tab's session the sign-in another tab renewed on the device. Throws where the
   * browser blocks the site's storage.
   */
  adopt(drive: P, session: Session): void {
    this.stores()?.session.setItem(this.key + drive, JSON.stringify(session));
  }

  /**
   * Keeps this tab's sign-in to the provider on the device, or takes the device's copy away, as its
   * `remember` now says.
   */
  rememberChanged(drive: P): void {
    const storage = this.stores();
    try {
      const kept = storage?.session.getItem(this.key + drive) ?? null;
      if (!this.remembers(drive)) {
        storage?.local.removeItem(this.key + drive);
      } else if (kept !== null) {
        storage?.local.setItem(this.key + drive, kept);
      }
    } catch {
      // As in write
    }
  }

  /**
   * Follows in this tab's session another tab's change to the device's sign-in, `newValue`, or null
   * where it's gone, and says whether this tab's sign-in followed. A sign-in taken off the device
   * as its remember was turned off stays in the tabs that have it, unless the site's data was
   * cleared, which `key` null says.
   */
  follow(drive: P, key: string | null, newValue: string | null): boolean {
    if (key !== null && newValue === null && !this.remembers(drive)) {
      return false;
    }
    try {
      if (newValue === null) {
        this.stores()?.session.removeItem(this.key + drive);
      } else {
        this.stores()?.session.setItem(this.key + drive, newValue);
      }
    } catch {
      // As in write
    }
    return true;
  }

  // The device's copy of the sign-in, as kept, where the provider's remember is on
  private onDeviceItem(drive: P): string | null {
    const local = this.stores()?.local;
    if (this.remembers(drive)) {
      return local?.getItem(this.key + drive) ?? null;
    }
    if (local !== undefined && local.getItem(this.key + drive) !== null) {
      local.removeItem(this.key + drive);
    }
    return null;
  }

  private stores(): KeyStorage | undefined {
    return this.storage ?? windowStorage();
  }
}

// The window's storage, looked up at each use: a browser that blocks the site's storage throws
function windowStorage(): KeyStorage | undefined {
  try {
    const { sessionStorage, localStorage } = globalThis;
    return sessionStorage && localStorage ? { session: sessionStorage, local: localStorage } : undefined;
  } catch {
    return undefined;
  }
}

/** The window, for its `storage`, `focus` and `blur` events, or undefined where there's none, as in a worker or Node. */
export function windowEvents(): KeyStorage['events'] {
  return typeof globalThis.addEventListener === 'function' ? globalThis : undefined;
}
