// Which ways Share via git offers to publish, in which order, and the one it shows first for
// where the workspace is kept: in this browser, in a folder on the device, or in a cloud drive.
import type { WorkspaceFolder } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import { keptWay, offersDrive, shareWays } from './share-ways.ts';

const signInDrive = async () => true;

const onDevice: Pick<WorkspaceFolder, 'drive'> = {};
const inDrive: Pick<WorkspaceFolder, 'drive'> = {
  drive: { id: 'google-drive', name: 'Google Drive' },
};
const inAccount: Pick<WorkspaceFolder, 'drive'> = {
  drive: { id: 'dagboard', name: 'dagboard.ai' },
};

describe('offersDrive', () => {
  it('offers a drive where the app signs in to one other than the account', () => {
    expect(
      offersDrive({
        signInDrive,
        drives: [
          { id: 'dagboard', name: 'dagboard.ai' },
          { id: 'google-drive', name: 'Google Drive' },
        ],
      })
    ).toBe(true);
  });

  it('offers none for the account alone, without sign-in, or without storage', () => {
    expect(
      offersDrive({
        signInDrive,
        drives: [{ id: 'dagboard', name: 'dagboard.ai' }],
      })
    ).toBe(false);
    expect(offersDrive({ signInDrive })).toBe(false);
    expect(
      offersDrive({ drives: [{ id: 'google-drive', name: 'Google Drive' }] })
    ).toBe(false);
    expect(offersDrive(undefined)).toBe(false);
  });
});

describe('shareWays', () => {
  it('lists the push, your own git and the drive, in that order', () => {
    expect(
      shareWays({ pushes: true, keepsInDrive: true }).map(({ value }) => value)
    ).toEqual(['push', 'git', 'drive']);
  });

  it('always offers your own git', () => {
    expect(
      shareWays({ pushes: false, keepsInDrive: false }).map(
        ({ value }) => value
      )
    ).toEqual(['git']);
  });
});

describe('keptWay', () => {
  it('shows the push first for a workspace kept in this browser alone', () => {
    expect(
      keptWay({ folder: undefined, pushes: true, keepsInDrive: true })
    ).toBe('push');
  });

  it('shows your own git first for a folder on the device, or where the app has no push', () => {
    expect(keptWay({ folder: onDevice, pushes: true, keepsInDrive: true })).toBe(
      'git'
    );
    expect(
      keptWay({ folder: undefined, pushes: false, keepsInDrive: true })
    ).toBe('git');
  });

  it("shows the drive first for a drive's folder, where drives are offered", () => {
    expect(keptWay({ folder: inDrive, pushes: true, keepsInDrive: true })).toBe(
      'drive'
    );
    expect(
      keptWay({ folder: inDrive, pushes: true, keepsInDrive: false })
    ).toBe('git');
  });

  it("treats a folder in the subscriber's account as one on the device", () => {
    expect(
      keptWay({ folder: inAccount, pushes: true, keepsInDrive: true })
    ).toBe('git');
  });
});
