// What each engine accepts in a tool definition, checked on every operation. The rules are
// the intersection of OpenAI's strict function calling, Anthropic tool use and MCP tool definitions:
// - names: OpenAI and Anthropic allow ^[a-zA-Z0-9_-]{1,64}$, MCP also allows dots and up to 128;
// - input schemas: all three need an object at the root. OpenAI's strict mode also needs
//   additionalProperties false and every property required on every object, optional values as a
//   union with null, and only a subset of keywords, with limited nesting;
// - output schemas: MCP needs an object at the root, since structured results are objects.

export type Schema = { [keyword: string]: unknown };

/** The keywords strict mode supports, of those the operations need. */
const strictKeywords = new Set([
  'type',
  'description',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'anyOf',
  '$defs',
  '$ref',
]);

const types = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);

/** Nesting deeper than this many objects is refused by some strict-mode versions. */
const maxDepth = 5;

export const namePattern = /^[a-zA-Z0-9_-]{1,64}$/;

/** The longest tool description we allow, short enough for every engine. */
export const maxDescription = 1024;

/** The type keyword as a list. */
function typeList(schema: Schema): string[] {
  const t = schema.type;
  return Array.isArray(t) ? t.map(String) : t === undefined ? [] : [String(t)];
}

/**
 * Problems with a tool's input schema, one message each, empty when every engine accepts it.
 * @param schema the input schema
 */
export function inputSchemaProblems(schema: Schema): string[] {
  const problems: string[] = [];
  if (schema.type !== 'object') problems.push('root: must be "type": "object"');
  for (const keyword of ['anyOf', 'oneOf', 'allOf', 'enum', 'not']) {
    if (keyword in schema) problems.push(`root: ${keyword} isn't allowed at the root`);
  }
  check(schema, 'root', 1, problems);
  return problems;
}

/**
 * @param schema a subschema
 * @param path where it is, for messages
 * @param depth how many objects deep it is
 * @param problems collects the messages
 */
function check(schema: Schema, path: string, depth: number, problems: string[]): void {
  for (const keyword of Object.keys(schema)) {
    if (!strictKeywords.has(keyword)) problems.push(`${path}: strict mode doesn't support ${keyword}`);
  }
  const list = typeList(schema);
  if (
    list.length === 0 &&
    !('anyOf' in schema) &&
    !('$ref' in schema) &&
    !('enum' in schema) &&
    !('const' in schema)
  ) {
    problems.push(`${path}: needs a type`);
  }
  for (const t of list) if (!types.has(t)) problems.push(`${path}: unknown type ${t}`);
  if (list.includes('object')) {
    if (depth > maxDepth) problems.push(`${path}: nested deeper than ${maxDepth} objects`);
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    if (typeof schema.properties !== 'object') problems.push(`${path}: an object needs properties`);
    if (schema.additionalProperties !== false) {
      problems.push(`${path}: an object needs "additionalProperties": false`);
    }
    const required = Array.isArray(schema.required) ? schema.required.map(String) : [];
    const names = Object.keys(properties);
    const missing = names.filter((n) => !required.includes(n));
    if (missing.length > 0) {
      problems.push(
        `${path}: every property must be required, make it nullable instead: ${missing.join(', ')}`,
      );
    }
    for (const n of required.filter((n) => !names.includes(n))) {
      problems.push(`${path}: requires ${n}, which isn't a property`);
    }
    for (const [name, sub] of Object.entries(properties)) {
      if (typeof sub.description !== 'string' || sub.description === '') {
        problems.push(`${path}.${name}: needs a description`);
      }
      check(sub, `${path}.${name}`, depth + 1, problems);
    }
  }
  if (list.includes('array')) {
    if (typeof schema.items !== 'object' || schema.items === null) {
      problems.push(`${path}: an array needs items`);
    } else {
      check(schema.items as Schema, `${path}[]`, depth, problems);
    }
  }
  if (Array.isArray(schema.anyOf)) {
    schema.anyOf.forEach((sub, i) => check(sub as Schema, `${path}.anyOf[${i}]`, depth, problems));
  }
}

/**
 * Problems with a tool's output schema: MCP needs an object at the root, and every type must be a
 * JSON Schema type.
 * @param schema the output schema
 */
export function outputSchemaProblems(schema: Schema): string[] {
  const problems: string[] = [];
  if (schema.type !== 'object') problems.push('root: must be "type": "object"');
  /** @param s a subschema */
  const walk = (s: unknown, path: string) => {
    if (!s || typeof s !== 'object') return;
    const sub = s as Schema;
    for (const t of typeList(sub)) if (!types.has(t)) problems.push(`${path}: unknown type ${t}`);
    for (const [name, p] of Object.entries((sub.properties ?? {}) as Record<string, unknown>)) {
      walk(p, `${path}.${name}`);
    }
    walk(sub.items, `${path}[]`);
    if (typeof sub.additionalProperties === 'object') walk(sub.additionalProperties, `${path}{}`);
  };
  walk(schema, 'root');
  return problems;
}
