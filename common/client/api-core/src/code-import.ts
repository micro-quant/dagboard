// What a conversion takes, as @microquant/contracts/code-import declares it, unless the
// backend gives its own (CodeImport.limits). Written out, since studio, which loads api-core,
// doesn't load that entry; backend-worker's tests check that the two agree.

export const CODE_IMPORT_LIMITS = {
  /** The name endings of the code: a Jupyter notebook, a Python module, a project's zip and an Excel workbook. */
  extensions: ['.ipynb', '.py', '.zip', '.xlsx', '.xlsm'] as readonly string[],
  /** The name endings of the workbooks among them, whose conversion takes no data files. */
  workbookExtensions: ['.xlsx', '.xlsm'] as readonly string[],
  /** The name endings of a data file the conversion takes alone, as its code: a CSV file. */
  tableExtensions: ['.csv'] as readonly string[],
  /** The most data files a conversion takes. */
  maxDataFiles: 10,
  /** The largest file a conversion takes, code or data, in bytes. */
  maxFileBytes: 20 * 1024 * 1024,
} as const;

/**
 * The estimate of a conversion, in US dollars, above which the app asks the user before it
 * converts: CodeImportEstimate's `high` is compared with it. As @microquant/contracts/code-import's
 * CONFIRM_CONVERSION_ABOVE, which backend-worker's tests check.
 */
export const CODE_IMPORT_CONFIRM_ABOVE = 2;
