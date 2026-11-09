import { schemaError } from '@microquant/contracts/json-schema';

import { t } from '../../core/i18n/locale.ts';

import { tableIsValid } from '../../core/custom/CustomTableCreator/utils/tableIsValid.ts';
import { scalarMapValidateUniqueKeys } from '../../core/custom/ScalarMapInput/utils/validate.ts';
import type {
  AnyVariable,
  ContainerType,
  ScalarMap,
  ScalarType,
  TableType,
} from '../types/LatestWidgetConfig.ts';

/** What a JSON field says of text that isn't JSON: what to check, with an example. */
export function invalidJson(): string {
  return t(
    'Invalid JSON: check the quotes, commas and brackets. Keys and text go in double quotes, as in {example}.',
    { example: '{"name": "value"}' }
  );
}

/**
 * The rules every value of a type and container has, whatever the variable: a json value parses, a
 * scalarmap's keys are unique, and a series' or dataframe's index is unique, with a row for every
 * combination of its values. An empty value meets them.
 * @returns the first rule the value breaks, or undefined
 */
export function typeRulesError(
  type: ScalarType,
  container: ContainerType,
  value: unknown
): string | undefined {
  if (value === null || value === undefined) return undefined;
  switch (container) {
    case 'series':
    case 'dataframe':
      return Array.isArray(value)
        ? tableIsValid(value as TableType)
        : undefined;
    case 'scalarmap':
      return Array.isArray(value)
        ? scalarMapValidateUniqueKeys(value as ScalarMap)
        : undefined;
    case 'scalar':
      if (type == 'json' && typeof value == 'string' && value != '') {
        try {
          JSON.parse(value);
        } catch {
          return invalidJson();
        }
      }
      return undefined;
    default:
      return undefined;
  }
}

/**
 * The first problem with a variable's value, as a form shows it: its type's rules, then a UI form's
 * own `isValid`, then the variable's `schema`.
 * @param variable a widget's setting or slot, a brick's input, or a form's field
 * @param value the value to check
 * @returns the problem, or undefined when the value is valid
 */
export function variableError(
  variable: AnyVariable,
  value: unknown
): string | undefined {
  const typeError = typeRulesError(variable.type, variable.container, value);
  if (typeError != undefined) return typeError;
  const formError =
    typeof variable.isValid == 'function'
      ? variable.isValid(value as never)
      : undefined;
  if (formError != undefined) return formError;
  return variable.schema == undefined
    ? undefined
    : schemaError(variable.schema, value);
}
