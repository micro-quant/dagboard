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
  switch (field.type) {
    case 'number':
    case 'int':
      return numberError(field, value as number);
    case 'multiselect':
      return choicesError(field, (value as string[]).length);
    case 'string':
    case 'textarea':
    case 'select':
      return textError(field, value as string);
    // A date, a datetime or a file has no bounds or pattern to check
    default:
      return undefined;
  }
}

/** Why a number isn't valid: an `int` field's that isn't whole, or one out of the field's limits. */
function numberError(
  { type, min, max }: Field,
  number: number
): string | undefined {
  if (type === 'int' && !Number.isInteger(number)) {
    return t('Must be a whole number');
  }
  if (min !== undefined && number < min)
    return t('Must be at least {min}', { min });
  if (max !== undefined && number > max)
    return t('Must be at most {max}', { max });
  return undefined;
}

/** Why a multiselect's choices aren't valid: fewer or more of them than the field's limits. */
function choicesError({ min, max }: Field, count: number): string | undefined {
  if (min !== undefined && count < min) {
    return t('Choose at least {min}', { min });
  }
  if (max !== undefined && count > max)
    return t('Choose at most {max}', { max });
  return undefined;
}

/**
 * Why a text isn't valid: shorter or longer than the field's limits, or not
 * matching its pattern, or a pattern that isn't a regular expression.
 */
function textError(
  { min, max, pattern }: Field,
  text: string
): string | undefined {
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
  if (pattern !== undefined) {
    const compiled = compilePattern(pattern);
    if (compiled === null) {
      return t("The pattern {pattern} isn't a regular expression", {
        pattern,
      });
    }
    if (!compiled.test(text)) return t('Must match {pattern}', { pattern });
  }
  return undefined;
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
