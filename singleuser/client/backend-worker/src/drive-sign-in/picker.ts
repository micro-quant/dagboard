// A drive's own picker, for a drive whose folders the app sees only once the user picks them, as
// Google Drive's with `drive.file`: a source from outside is read through it. The picker is a page
// that sends its window back to the app's sign-in page with the item picked, as a sign-in does,
// and the drive lets the app read that folder from then on. The fakes' picker is such a page, in
// place of Google's Picker.

import type { Answer } from './answer.ts';

/** A folder the user picked in a drive's own picker: the drive's id for it, and its name. */
export interface DrivePick {
  id: string;
  name: string;
}

/** The URL the picker's window goes to: the picker's page, at the item `item` where a link names one. */
export function pickerUrl(picker: string, redirect: string, state: string, item?: string): string {
  const url = new URL(picker);
  url.search = new URLSearchParams({ redirect_uri: redirect, state, ...(item !== undefined && { item }) }).toString();
  return url.href;
}

/** The folder the picker's answer names, by its id where it gives no name, or undefined where it names none. */
export const pickOf = (answer: Answer | undefined): DrivePick | undefined =>
  (answer?.picked ? { id: answer.picked, name: answer.name || answer.picked } : undefined);
