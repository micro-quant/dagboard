// The types of code a conversion takes, as the pick names them in the user's language, and the
// ones a backend's limits take.
import { CODE_IMPORT_LIMITS, type CodeImportLimits } from '@microquant/api-core';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import { codeExtensionsOf } from './kinds.ts';

/** A type of code a conversion takes, as the pick names it, in the user's language. */
export interface CodeType {
  extensions: readonly string[];
  /** "The assistant turns …" */
  readonly intro: string;
  /** "No … yet" */
  readonly noun: string;
  /** "Choose …" */
  readonly pick: string;
  /** "A conversion takes …" */
  readonly named: string;
}

export const CODE_TYPES: CodeType[] = [
  {
    extensions: ['.ipynb'],
    get intro() {
      return t('a Jupyter notebook');
    },
    get noun() {
      return t('notebook');
    },
    get pick() {
      return t('a notebook');
    },
    get named() {
      return t('a notebook (.ipynb)');
    },
  },
  {
    extensions: ['.py'],
    get intro() {
      return t('a Python module');
    },
    get noun() {
      return t('module');
    },
    get pick() {
      return t('a module');
    },
    get named() {
      return t('a Python module (.py)');
    },
  },
  {
    extensions: ['.zip'],
    get intro() {
      return t('a project as a zip of its notebooks, modules and data');
    },
    get noun() {
      return t('project');
    },
    get pick() {
      return t('a zip');
    },
    get named() {
      return t("a project's zip (.zip)");
    },
  },
  {
    extensions: CODE_IMPORT_LIMITS.workbookExtensions,
    get intro() {
      return t('an Excel workbook');
    },
    get noun() {
      return t('workbook');
    },
    get pick() {
      return t('a workbook');
    },
    get named() {
      return t('an Excel workbook (.xlsx, .xlsm)');
    },
  },
  {
    extensions: CODE_IMPORT_LIMITS.tableExtensions,
    get intro() {
      return t('a CSV file');
    },
    get noun() {
      return t('CSV file');
    },
    get pick() {
      return t('a CSV file');
    },
    get named() {
      return t('a CSV file alone (.csv)');
    },
  },
];

/** The types of code a backend's limits take: ai-assistant's take notebooks and modules only. */
export const codeTypesOf = (limits: CodeImportLimits) => {
  const extensions = codeExtensionsOf(limits);
  return CODE_TYPES.filter((type) =>
    type.extensions.some((extension) => extensions.includes(extension))
  );
};

/** "a, b, or c", in the user's language. */
export const either = (items: string[]): string =>
  formatList(items, 'disjunction');
