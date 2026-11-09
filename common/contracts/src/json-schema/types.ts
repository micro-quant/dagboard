// The types of the validator's schemas and problems.

/** A JSON Schema: an object of keywords, or true or false. */
export type JsonSchema = boolean | { readonly [keyword: string]: unknown };

/** A JSON type, as the type keyword names it. */
export type JsonType = 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object' | 'null';

/**
 * The rules a widget setting or slot sets on its value, as a JSON Schema of the keywords this
 * validator supports. errorMessage, as ajv-errors spells it, is the text a form shows instead of
 * the validator's own: one for any problem, or one per keyword of this schema.
 */
export interface ValueSchema {
  readonly type?: JsonType | readonly JsonType[];
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly format?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
  readonly exclusiveMaximum?: number;
  readonly multipleOf?: number;
  readonly items?: ValueSchema | boolean;
  readonly prefixItems?: readonly (ValueSchema | boolean)[];
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly uniqueItems?: boolean;
  readonly properties?: { readonly [name: string]: ValueSchema | boolean };
  readonly required?: readonly string[];
  readonly additionalProperties?: ValueSchema | boolean;
  readonly allOf?: readonly (ValueSchema | boolean)[];
  readonly anyOf?: readonly (ValueSchema | boolean)[];
  readonly oneOf?: readonly (ValueSchema | boolean)[];
  readonly not?: ValueSchema | boolean;
  readonly if?: ValueSchema | boolean;
  readonly then?: ValueSchema | boolean;
  readonly else?: ValueSchema | boolean;
  readonly title?: string;
  readonly description?: string;
  readonly errorMessage?: string | { readonly [keyword: string]: string };
}

/** One way a value fails a schema: where, as a JSON Pointer ('' for the value itself), and why. */
export interface SchemaProblem {
  path: string;
  /** The keyword that failed. */
  keyword: string;
  message: string;
}

/** A schema object, whose keywords the validator reads. */
export type SchemaObject = { readonly [keyword: string]: unknown };
