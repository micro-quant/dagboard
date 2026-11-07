// The kinds of code file a conversion tells apart by their names' endings: a workbook, which holds
// its data; a CSV file, which on a backend that takes one alone (tableExtensions) is the code,
// converting as a workbook with one table, and beside code is that code's data; and the code a
// backend's limits take.
import { CODE_IMPORT_LIMITS, type CodeImportLimits } from '@microquant/api-core';

export const endsIn = (name: string, extensions: readonly string[] = []) =>
  extensions.some((extension) => name.toLowerCase().endsWith(extension));

export const isWorkbook = (name: string) =>
  endsIn(name, CODE_IMPORT_LIMITS.workbookExtensions);

/** Whether the code file named is a CSV file, which converts alone, as a workbook with one table. */
export const isTable = (name: string) =>
  endsIn(name, CODE_IMPORT_LIMITS.tableExtensions);

/**
 * Whether the code file named holds its data, as a workbook does, or is its data, as a CSV file
 * is: its conversion takes no data files, and the AI vendor gets only the first rows.
 */
export const isSheet = (name: string) => isWorkbook(name) || isTable(name);

/** What the code file named is, as the conversion's steps select it: the workbook, the CSV file or the code. */
export const codeNoun = (name: string) =>
  isWorkbook(name) ? 'workbook' : isTable(name) ? 'table' : 'code';

/** The name endings of the code a backend's limits take: its code's, and a CSV file's alone where it takes one. */
export const codeExtensionsOf = ({
  extensions,
  tableExtensions = [],
}: CodeImportLimits) => [...extensions, ...tableExtensions];

/** Whether the backend's limits take the file named as code, a CSV file alone aside. */
export const takes = (name: string, limits: CodeImportLimits) =>
  endsIn(name, limits.extensions);
