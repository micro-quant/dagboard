// A record's fields and values: the types a field can have, a field as a Fields setting lists it
// and with its type settled, and the values a field holds.
import type { Any } from '@microquant/model/dashboards/types/LatestWidgetConfig';

/** The types a Fields setting can give a field, each with its own control in a form. */
export const FIELD_TYPES = [
  'string',
  'textarea',
  'number',
  'int',
  'boolean',
  'date',
  'datetime',
  'select',
  'multiselect',
] as const;

/**
 * The types a record's field can have: those a Fields setting names, and `file`, a bytes column's,
 * such as an image, which keeps its media type and data.
 */
export type FieldType = (typeof FIELD_TYPES)[number] | 'file';

/** A field of a record, as the Form's and the Card's Fields setting lists it. */
export interface RecordField {
  name: string;
  /** What the form and the card call it: its name, by default. */
  label?: string;
  /** Its type: its column's in a connected table, or `string`, by default. */
  type?: FieldType;
  required?: boolean;
  /** A select's or a multiselect's choices. */
  options?: string[];
  /** The least and most a number may be, the shortest and longest a text, or the fewest and most choices. */
  min?: number;
  max?: number;
  /** A regular expression that a text must match, as JSON Schema's `pattern` does: anywhere in it, unless it's anchored. */
  pattern?: string;
  /** A line under its control. */
  help?: string;
  placeholder?: string;
  /** The section the form shows it in, under the section's name. */
  section?: string;
  /** How the card shows it: a Numeral.js format for a number, or a Moment.js format for a date. */
  format?: string;
}

/** A field with its type settled, and whether it's one of its table's index columns. */
export interface Field extends RecordField {
  type: FieldType;
  index?: boolean;
}

/** A field's value: a text, a number, a yes or no, a date, a multiselect's choices, or a file. Empty is null. */
export type FieldValue = string | number | boolean | Date | string[] | Any | null;

/** Whether a value is a file: its media type and its data, in base64, as a bytes column holds it. */
export function isFile(value: unknown): value is Any {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    typeof (value as Any).value === 'string'
  );
}

/** A record, its values by field name. */
export type FormRecord = Record<string, FieldValue>;

/** A field's label: its own, or its name. */
export function fieldLabel(field: RecordField): string {
  return field.label ?? field.name;
}
