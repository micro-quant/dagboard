// A conversion's operations as the user reads them in its steps' list: what each did, to the
// brick, the dagboard or the file it named.
import type { CodeImportOperation } from '@microquant/api-core';
import { displayText } from '@microquant/contracts/names';
import { t } from '@microquant/model/core/i18n/locale';

// What each operation did, as the list shows it, in the user's language
const VERBS: Record<string, () => string> = {
  analyze_code: () => t('analysed'),
  read_code: () => t('read'),
  analyze_project: () => t('read the overview of'),
  analyze_sheet: () => t('analysed'),
  read_sheet: () => t('read the cells of'),
  create_function: () => t('wrote the Logic Brick'),
  get_function: () => t('read the Logic Brick'),
  call_function: () => t('ran the Logic Brick'),
  probe_url: () => t('tried a URL'),
  validate_function_syntax: () => t('checked the syntax of'),
  list_functions: () => t('listed the Logic Bricks'),
  list_runtime_environments: () => t('listed the runtimes'),
  widget_catalog: () => t('read the Input and Viz Bricks'),
  list_dagboards: () => t('listed the dagboards'),
  get_dagboard: () => t('read the dagboard'),
  validate_dagboard: () => t('checked the dagboard'),
  save_dagboard: () => t('saved the dagboard'),
  compute_dag: () => t('computed the dagboard'),
  import_bundle: () => t('handed over the dagboard'),
};

const DAGBOARD_TYPE = 'mq.dagboard.Dagboard/';

// The operations whose target is a brick's id
const BRICK_OPERATIONS = new Set([
  'create_function',
  'get_function',
  'call_function',
  'validate_function_syntax',
]);

/** What an operation did, such as "wrote the Logic Brick load_sales". */
export function describe({ operation, target }: CodeImportOperation): string {
  if (operation === 'ask_specialist') {
    return t('handed the file to the {specialist} specialist', {
      specialist: target,
    });
  }
  const verb = VERBS[operation]?.() ?? operation;
  // A dagboard's resource id, by its name, and a brick's as people read it
  const named = target.startsWith(DAGBOARD_TYPE)
    ? target.slice(target.lastIndexOf('/') + 1)
    : BRICK_OPERATIONS.has(operation)
      ? displayText(target)
      : target;
  return named === ''
    ? verb
    : t('{did} {target}', { did: verb, target: named });
}
