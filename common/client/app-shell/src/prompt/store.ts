import type { AiVendor } from '@microquant/contracts/assistant';
import { create } from 'zustand';

/**
 * What the prompt holds, its text, its files and a repo's URL, kept while the user goes elsewhere
 * first, such as to the samples, and whether the dagboard.ai site handed it off, with the provider
 * picked there, until the prompt shows it.
 */
export const usePromptText = create<{
  text: string;
  setText: (text: string) => void;
  files: File[];
  setFiles: (files: File[]) => void;
  /** A public GitHub repo's URL, or a folder's, to convert; empty for none. */
  repo: string;
  setRepo: (repo: string) => void;
  handedOff?: { vendor?: AiVendor };
}>((set) => ({
  text: '',
  setText: (text) => set({ text }),
  files: [],
  setFiles: (files) => set({ files }),
  repo: '',
  setRepo: (repo) => set({ repo }),
}));
