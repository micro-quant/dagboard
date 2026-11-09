// A JSON Schema validator for the part of draft 2020-12 that widget manifests and widget values use:
// the rules a widget's settings and slots set on their values, and the schema of a
// widget package's widget.json. It interprets a schema as it walks the value, so it generates no
// code: the single-user app's CSP has no 'unsafe-eval', which validators that compile schemas to
// functions, such as Ajv, need.
//
// The validator is in json-schema/, one module per part, and its public names are re-exported here:
// the schema and problem types in types.ts; the keywords it knows in keywords.ts; values
// as JSON holds them in values.ts; the messages' words in messages.ts; the pattern keyword's
// expressions in patterns.ts; $ref in refs.ts; and the walk over a schema and a value in validator.ts.

import type { JsonSchema, SchemaProblem, ValueSchema } from './json-schema/types.ts';
import { Validator } from './json-schema/validator.ts';
import { jsonValue } from './json-schema/values.ts';

export type { JsonSchema, JsonType, SchemaProblem, ValueSchema } from './json-schema/types.ts';
export { supportedKeywords } from './json-schema/keywords.ts';

/**
 * Every way a value fails a schema, empty when it's valid. The value is checked as JSON holds it,
 * so a Date is its ISO string. A $ref must point inside the schema, such as #/$defs/slot.
 * @param schema the schema
 * @param value the value
 */
export function schemaProblems(schema: JsonSchema | ValueSchema, value: unknown): SchemaProblem[] {
  const root = schema as JsonSchema;
  return new Validator(root).validate(root, jsonValue(value), '');
}

/**
 * The first way a value fails a schema, as a form shows it, or undefined when it's valid.
 * @param schema the schema
 * @param value the value
 */
export function schemaError(schema: JsonSchema | ValueSchema, value: unknown): string | undefined {
  return schemaProblems(schema, value)[0]?.message;
}

/**
 * The problems as lines of text, each its path and message, such as `/widget/kind: Must be one of
 * "input", "visualization"`.
 * @param problems the problems
 */
export function formatProblems(problems: readonly SchemaProblem[]): string[] {
  return problems.map((p) => `${p.path || '/'}: ${p.message}`);
}
