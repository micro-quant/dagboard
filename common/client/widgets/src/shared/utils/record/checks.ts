// A record's checks: why a field's value isn't valid, by its type, whether it's required, its
// limits and its pattern, and each invalid field's error.
import { t } from '@microquant/model/core/i18n/locale';

import type { Field, FieldValue, FormRecord } from './field.ts';
import { isEmpty } from './value.ts';

/**
 * Why a field's value isn't valid: it's required and empty, a number out of its limits or not
 * whole, a text out of its lengths or not matching its pattern, or too few or many choices.
 * A boolean that's required must be true, as a checkbox that must be ticked.
 */
export function fieldError(
  field: Field,
  value: FieldValue | undefined
): string | undefined {
  if (field.type === 'boolean') {
    return field.required && value !== true
      ? t('This field is required')
      : undefined;
  }
  if (isEmpty(value)) {
    return field.required ? t('This field is required') : undefined;
  }
  const { min, max } = field;
  switch (field.type) {
    case 'number':
    case 'int': {
      const number = value as number;
      if (field.type === 'int' && !Number.isInteger(number)) {
        return t('Must be a whole number');
      }
      if (min !== undefined && number < min)
        return t('Must be at least {min}', { min });
      if (max !== undefined && number > max)
        return t('Must be at most {max}', { max });
      return undefined;
    }
    case 'multiselect': {
      const count = (value as string[]).length;
      if (min !== undefined && count < min) {
        return t('Choose at least {min}', { min });
      }
      if (max !== undefined && count > max)
        return t('Choose at most {max}', { max });
      return undefined;
    }
    case 'string':
    case 'textarea':
    case 'select': {
      const text = value as string;
      if (min !== undefined && text.length < min) {
        return t(
          'Must be at least {count, plural, one {# character} other {# characters}}',
          { count: min }
        );
      }
      if (max !== undefined && text.length > max) {
        return t(
          'Must be at most {count, plural, one {# character} other {# characters}}',
          { count: max }
        );
      }
      if (field.pattern !== undefined) {
        const pattern = compilePattern(field.pattern);
        if (pattern === null) {
          return t("The pattern {pattern} isn't a regular expression", {
            pattern: field.pattern,
          });
        }
        if (!pattern.test(text))
          return t('Must match {pattern}', { pattern: field.pattern });
      }
      return undefined;
    }
    // A date, a datetime or a file has no bounds or pattern to check
    default:
      return undefined;
  }
}

/**
 * A field's pattern as a regular expression: with the `u` flag, so that it reads \p{…} and whole
 * characters, or without flags when it isn't valid in `u` mode, as the Fields' check compiles it.
 * So a pattern the check accepts, such as ^\d{3}\-\d{4}$, is enforced.
 * @returns null when it isn't a regular expression at all
 */
export function compilePattern(pattern: string): RegExp | null {
  for (const flags of ['u', '']) {
    try {
      return new RegExp(pattern, flags);
    } catch {
      // the next flags
    }
  }
  return null;
}

/** Each field's error, for the fields whose values aren't valid. */
export function recordErrors(
  fields: readonly Field[],
  record: FormRecord
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const error = fieldError(field, record[field.name]);
    if (error !== undefined) errors[field.name] = error;
  }
  return errors;
}
