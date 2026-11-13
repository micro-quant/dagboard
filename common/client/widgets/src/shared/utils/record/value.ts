// A field's value: as a field of its type holds it, whether it's empty, and each field's empty value.
import { isFile, type Field, type FieldValue, type FormRecord } from './field.ts';

/** A value as a field of its type holds it, from a column of the same type or another. */
export function fieldValue(field: Field, value: unknown): FieldValue {
  if (value === null || value === undefined) {
    return field.type === 'multiselect' ? [] : null;
  }
  switch (field.type) {
    case 'number':
    case 'int': {
      const number = typeof value === 'number' ? value : Number(value);
      return typeof value === 'boolean' || value === '' || Number.isNaN(number)
        ? null
        : number;
    }
    case 'boolean':
      return typeof value === 'string'
        ? ['true', 'yes', '1'].includes(value.toLowerCase())
        : Boolean(value);
    case 'date':
    case 'datetime': {
      const date =
        value instanceof Date ? value : new Date(value as string | number);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    case 'multiselect': {
      if (Array.isArray(value)) return value.map(String);
      const text = String(value).trim();
      if (text === '') return [];
      try {
        const list: unknown = JSON.parse(text);
        if (Array.isArray(list)) return list.map(String);
      } catch {
        // a list written as text, such as a, b
      }
      return text.split(',').map((choice) => choice.trim());
    }
    case 'file':
      return isFile(value) ? value : null;
    // Text and a choice hold a string: a date as ISO 8601, anything else as its text
    default:
      return value instanceof Date ? value.toISOString() : String(value);
  }
}

/** Each field's empty value: no text, number, date or choice, and false. */
export function emptyRecord(fields: readonly Field[]): FormRecord {
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      field.type === 'boolean'
        ? false
        : field.type === 'multiselect'
          ? []
          : null,
    ])
  );
}

/** Whether a value is empty: no text, number, date or choice. */
export function isEmpty(value: FieldValue | undefined): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '') ||
    (typeof value === 'number' && Number.isNaN(value)) ||
    (Array.isArray(value) && value.length === 0) ||
    (isFile(value) && value.value === '')
  );
}
