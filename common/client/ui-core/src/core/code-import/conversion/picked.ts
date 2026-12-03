// What the user picked for a conversion: the code, or a repo's URL in place of it, the data files
// and the prompt; what of it a conversion converts; and the files given at once, such as the
// prompt's, as a pick.
import type { CodeImportLimits } from '@microquant/api-core';

import { endsIn, isSheet, takes } from './kinds.ts';
import { repoLabel } from './repo.ts';

/**
 * What the user picked: the code, or a workbook, or a CSV file alone, or else a repo's URL, as the
 * user gave it, the data files the code reads, and the prompt.
 */
export interface Picked {
  code: File | null;
  /** A public GitHub repo's URL, or a folder's, on a backend that reads repos (`convertRepo`); absent or empty for none. */
  repo?: string;
  data: File[];
  prompt: string;
}

export const NOTHING_PICKED: Picked = { code: null, data: [], prompt: '' };

/**
 * What a conversion converted, as the edition's analytics count it, by the kind of the code's file
 * alone, never its name: a repo, a notebook, a workbook or a CSV file, a project's zip, or else a
 * script. Nothing picked counts as a script.
 */
export function conversionKind(
  picked: Picked
): 'notebook' | 'script' | 'project' | 'spreadsheet' | 'repo' {
  const { code } = picked;
  if (code === null) {
    return (picked.repo?.trim() ?? '') === '' ? 'script' : 'repo';
  }
  if (endsIn(code.name, ['.ipynb'])) return 'notebook';
  if (isSheet(code.name)) return 'spreadsheet';
  if (endsIn(code.name, ['.zip'])) return 'project';
  return 'script';
}

/** What a conversion converts: the code the user picked, or else a repo's URL. */
export type Convertible = Picked &
  ({ code: File } | { code: null; repo: string });

/** What the user picked, when it has the code or a repo's URL to convert. */
export function convertibleOf(picked: Picked): Convertible | undefined {
  if (picked.code) return { ...picked, code: picked.code };
  const repo = picked.repo?.trim() ?? '';
  return repo === '' ? undefined : { ...picked, code: null, repo };
}

/** What a conversion converts, as its steps name it: the code's file, or the repo. */
export const convertedName = (picked: Convertible) =>
  picked.code === null ? repoLabel(picked.repo) : picked.code.name;

/**
 * The files given at once, such as the prompt's, as a conversion's pick: the first that the
 * backend takes as code is the code, and the others its data files. With none, the first CSV file
 * is the code, on a backend that takes one alone.
 */
export function pickedOf(
  files: File[],
  prompt: string,
  limits: CodeImportLimits
): Picked {
  const code =
    files.find(({ name }) => takes(name, limits)) ??
    files.find(({ name }) => endsIn(name, limits.tableExtensions)) ??
    null;
  return { code, data: files.filter((file) => file !== code), prompt };
}
