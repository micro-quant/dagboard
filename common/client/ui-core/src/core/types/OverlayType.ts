import type { BundleOrigin, CodeImportResult } from '@microquant/api-core';

export type OverlayType =
  // The Settings dialog, at the section with this id, or at its first
  | { type: 'settings'; section?: string }
  | { type: 'appearanceDrawer' }
  // Only for a backend with bundles: Share via git
  | { type: 'shareRepo' }
  // Only for a backend with sources: Import from a repo or folder
  | { type: 'addSource' }
  // Only for a backend with sources: Update, for the dagboards the user added from one source
  | { type: 'updateSource'; origin: BundleOrigin; dagboards: string[] }
  // Only for a backend with sources side by side: Add a source
  | { type: 'addWorkspaceSource' }
  // Only for a backend with sources side by side: Check for updates, for a source the app reads at a version, such as a git source's commit
  | { type: 'reviewSourceUpdate'; namespace: string }
  // Only for a backend with sources side by side: Use, which copies a source's dagboard into the
  // workspace. `back` is the Settings section that Cancel returns to, when it opened from one
  | { type: 'useSourceDagboard'; namespace: string; id: string; back?: string }
  // Only for a backend with sources side by side: Remove, which first names the dagboards that use
  // the source, a source the user added
  | { type: 'removeWorkspaceSource'; namespace: string }
  // Only for a backend whose workspace pins a Python environment release: the check of an update to
  // `release`, and its confirmation
  | { type: 'environmentUpdate'; release: string }
  // Only for a backend with sources side by side: the update of a git library across the
  // workspace's dagboards, to the commit `to` the user trusted, which `version` names. With
  // `editing`, edit mode's libraries banner started it, once it moved the open dagboard's bricks in
  // its unsaved changes: the update leaves out `editing.dagboard`, the workspace's dagboard it is,
  // if it's one, and closing goes back to it. With `broughtIn`, the user chose the version of a
  // dagboard brought into the workspace, which is open, with the dagboard's id: closing goes back
  // to it, or on to the `next` library's update, where it chose several. With `rollBack`, Settings'
  // Previous versions started it, to move the workspace's lock back to an earlier state, one
  // library after the other, each moving the dagboards off `forks`, the user's own commits that
  // replaced it since, too. With `fork`, Edit this brick started it, once it made `to`, a commit of
  // the user's own, which replaces the library across the workspace's dagboards that pass
  | {
      type: 'libraryUpdate';
      repo: string;
      to: string;
      version: string;
      editing?: { dagboard?: string };
      broughtIn?: string;
      next?: { repo: string; to: string; version: string; forks?: string[] }[];
      rollBack?: boolean;
      forks?: string[];
      fork?: boolean;
    }
  // Only for a backend with bundles and the conversion of code. `handedOff` is a file and a prompt
  // the user gave elsewhere, such as on the dagboard.ai site's landing, to start from:
  // `code` is null when the file didn't reach the app. With `converted`, the assistant's panel
  // converted them, or the `repo` at that URL, with their `data` files, and the modal
  // opens at the result
  | {
      type: 'convertCode';
      handedOff?: {
        code: File | null;
        repo?: string;
        data?: File[];
        prompt: string;
        converted?: CodeImportResult;
      };
    }
  | { type: 'mobileMenu'; showInputs: boolean };
