// The keywords the validator knows.

/** The keywords that only describe a schema, which validation ignores. */
const annotations = [
  '$schema',
  '$id',
  '$comment',
  '$defs',
  'title',
  'description',
  'default',
  'examples',
  'deprecated',
  'readOnly',
  'writeOnly',
  'errorMessage',
];

/** The keywords this validator checks. */
const assertions = [
  '$ref',
  'type',
  'enum',
  'const',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'items',
  'prefixItems',
  'minItems',
  'maxItems',
  'uniqueItems',
  'properties',
  'required',
  'additionalProperties',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
];

/** Every keyword this validator knows. Any other is ignored, as JSON Schema ignores unknown keywords. */
export const supportedKeywords: readonly string[] = [...assertions, ...annotations];
