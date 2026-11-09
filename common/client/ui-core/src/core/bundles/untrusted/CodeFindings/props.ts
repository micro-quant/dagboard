// What CodeFindings is given: the files to check, what the user trusts and its description, and
// how the findings name the files, with the defaults for Logic Bricks and for widgets' files.
import type { CodeReviewFile, CodeReviewUpdate } from '@microquant/api-core';

/** A Logic Brick to check: its path and code, and the name the dialog lists it by, when another. */
export type CheckedFile = CodeReviewFile & { label?: string };

export interface CodeFindingsProps {
  /** What the user trusts, which the review gets as the source's title. */
  name: string;
  /** What its dagboards say they do, which the review compares the code with. */
  description: string;
  files: CheckedFile[];
  /** The top-level modules the files may import besides the runtime's and their own, such as the rest of a repo's. */
  modules?: string[];
  /** An update's diff and commit messages, which the review reads too. */
  update?: CodeReviewUpdate;
  /**
   * What the files are, as the findings name them, and what `description` is, as the review offer
   * names it. Default: Logic Bricks, or files once a widget's code is among them, and the
   * dagboards' descriptions.
   */
  words?: FindingsWords;
}

/** How the findings name what they check, as their messages select it. */
export interface FindingsWords {
  /** Logic Bricks, or files. */
  file: 'brick' | 'file';
  /** What the review gets as `description`: the dagboards' descriptions, or a package's own. */
  described: 'dagboards' | 'package';
}

export const BRICKS: FindingsWords = { file: 'brick', described: 'dagboards' };

// Logic Bricks with a widget's script or stylesheet among them
export const FILES: FindingsWords = { ...BRICKS, file: 'file' };

/** The description the review gets for dagboards: each one's id and its description, if it has one. */
export const dagboardsDescription = (
  dagboards: { id: string; description?: string }[]
): string =>
  dagboards
    .map(({ id, description }) => (description ? `${id}: ${description}` : id))
    .join('\n');
