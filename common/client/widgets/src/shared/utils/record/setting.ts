// The Form's and the Card's Fields setting: a JSON list of fields, or a JSON Schema of an object
// whose properties are the fields, and the rules it's checked against.
import {
  schemaProblems,
  type ValueSchema,
} from '@microquant/contracts/json-schema';
import { t } from '@microquant/model/core/i18n/locale';

import { FIELD_TYPES, type FieldType, type RecordField } from './field.ts';

/** The rules of a Fields setting's list, which the Form and the Card check it against. */
export const FIELDS_SCHEMA: ValueSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      label: { type: 'string' },
      type: { enum: FIELD_TYPES },
      required: { type: 'boolean' },
      options: { type: 'array', items: { type: 'string' } },
      min: { type: 'number' },
      max: { type: 'number' },
      pattern: { type: 'string', format: 'regex' },
      help: { type: 'string' },
      placeholder: { type: 'string' },
      section: { type: 'string' },
      format: { type: 'string' },
    },
    required: ['name'],
    additionalProperties: false,
  },
};

/** A JSON Schema property's field: its type, enum, format and limits, as JSON Schema says them. */
export function schemaField(
  name: string,
  property: Record<string, unknown>,
  required: boolean
): RecordField {
  const { type, title, description, format, pattern } = property;
  const items = property.items as Record<string, unknown> | undefined;
  const choices = (values: unknown) =>
    Array.isArray(values) ? values.map(String) : undefined;
  const options = choices(property.enum) ?? choices(items?.enum);
  const fieldType: FieldType =
    type === 'array'
      ? 'multiselect'
      : options !== undefined
        ? 'select'
        : type === 'integer'
          ? 'int'
          : type === 'number'
            ? 'number'
            : type === 'boolean'
              ? 'boolean'
              : format === 'date'
                ? 'date'
                : format === 'date-time'
                  ? 'datetime'
                  : 'string';
  const number = (key: string) =>
    typeof property[key] === 'number' ? (property[key] as number) : undefined;
  const field: RecordField = { name, type: fieldType };
  if (typeof title === 'string') field.label = title;
  if (required) field.required = true;
  if (options !== undefined) field.options = options;
  const min = number('minimum') ?? number('minLength') ?? number('minItems');
  const max = number('maximum') ?? number('maxLength') ?? number('maxItems');
  if (min !== undefined) field.min = min;
  if (max !== undefined) field.max = max;
  if (typeof pattern === 'string') field.pattern = pattern;
  if (typeof description === 'string') field.help = description;
  return field;
}

/**
 * The fields a Fields setting lists: a JSON list of fields, or a JSON Schema of an object, whose
 * properties are the fields, in order.
 * @returns the fields, or why the setting isn't valid
 */
export function parseFields(text: string | null | undefined): {
  fields: RecordField[];
  error?: string;
} {
  if (text === null || text === undefined || text.trim() === '') {
    return { fields: [] };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { fields: [], error: t('Fields must be JSON') };
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'properties' in value
  ) {
    const schema = value as {
      properties: Record<string, Record<string, unknown>>;
      required?: unknown;
    };
    const required = new Set(
      Array.isArray(schema.required) ? schema.required : []
    );
    value = Object.entries(schema.properties ?? {}).map(([name, property]) =>
      schemaField(name, property ?? {}, required.has(name))
    );
  }
  const problems = schemaProblems(FIELDS_SCHEMA, value);
  if (problems.length > 0) {
    const { path, message } = problems[0]!;
    return {
      fields: [],
      error:
        path === ''
          ? t('Fields: {problem}', { problem: message })
          : t('Fields at {path}: {problem}', { path, problem: message }),
    };
  }
  const fields = value as RecordField[];
  const twice = fields.find(
    ({ name }, i) => fields.findIndex((field) => field.name === name) !== i
  );
  if (twice !== undefined) {
    return { fields: [], error: t('Fields name {name} twice', { name: twice.name }) };
  }
  return { fields };
}
