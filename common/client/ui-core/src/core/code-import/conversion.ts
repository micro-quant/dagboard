// What a conversion takes and how it runs, for its modal and for the
// assistant's panel, where the single-user app's prompt converts a file it holds: the
// files and the prompt the user picked, or a public GitHub repo's URL in place of the code, on a
// backend that reads repos, why a backend would refuse them, the line on what the AI
// vendor gets, the operations as the user reads them, and the conversion's request. On a backend
// that takes one (tableExtensions), a CSV file alone is the code, which converts as a workbook with
// one table, and beside code, it's that code's data.
//
// Its parts live in conversion/, and this module re-exports them: picked.ts, what the user picked
// and what of it converts; kinds.ts, the workbook, the CSV file and the code by their names;
// code-types.ts, the types of code as the pick names them; repo.ts, a repo's URL and what the
// review says was read of it; sizes.ts, files' sizes in the chosen formats; problems.ts, why a
// backend would refuse a pick within its limits; vendor.ts, what the AI vendor gets;
// operations.ts, the operations as the user reads them; and request.ts, the conversion's request.
export { codeTypesOf, either } from './conversion/code-types.ts';
export { codeExtensionsOf, codeNoun, isSheet, isTable, isWorkbook } from './conversion/kinds.ts';
export { describe } from './conversion/operations.ts';
export {
  conversionKind,
  convertedName,
  convertibleOf,
  NOTHING_PICKED,
  pickedOf,
  type Convertible,
  type Picked,
} from './conversion/picked.ts';
export { problemOf, problemOfFiles } from './conversion/problems.ts';
export { isRepoUrl, repoLabel, sourceLine, sourceUrl } from './conversion/repo.ts';
export { convertPicked } from './conversion/request.ts';
export { fileLabel } from './conversion/sizes.ts';
export { useVendorName, vendorLine } from './conversion/vendor.ts';
