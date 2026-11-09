/** The languages the editor shows code in. */
export type CodeLanguage = 'python' | 'r';

// Each language's usual indentation, in spaces, for code that has none to detect: PEP 8's for
// Python, and the tidyverse style's for R
export const INDENT_SIZE: Record<CodeLanguage, number> = { python: 4, r: 2 };
