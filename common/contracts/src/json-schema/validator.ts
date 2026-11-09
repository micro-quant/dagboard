// The validator itself: it walks a schema and a value together, keyword by keyword, and gives
// every problem it finds, with the schema's own errorMessage in place of its message where one is set.

import { article, plural, show } from './messages.ts';
import { compile } from './patterns.ts';
import { resolve } from './refs.ts';
import type { JsonSchema, SchemaObject, SchemaProblem } from './types.ts';
import { equal, hasType, isObject, pointer } from './values.ts';

export class Validator {
  private readonly root: JsonSchema;

  constructor(root: JsonSchema) {
    this.root = root;
  }

  validate(schema: JsonSchema, value: unknown, path: string): SchemaProblem[] {
    if (schema === true) return [];
    if (schema === false) return [{ path, keyword: 'false', message: "Isn't allowed" }];
    const problems = this.keywords(schema, value, path);
    const custom = schema.errorMessage;
    if (problems.length === 0 || custom === undefined) return problems;
    if (typeof custom === 'string') return [{ path, keyword: 'errorMessage', message: custom }];
    if (!isObject(custom)) return problems;
    return problems.map((p) =>
      p.path === path && typeof custom[p.keyword] === 'string'
        ? { ...p, message: custom[p.keyword] as string }
        : p,
    );
  }

  private keywords(schema: SchemaObject, value: unknown, path: string): SchemaProblem[] {
    const problems: SchemaProblem[] = [];
    const fail = (keyword: string, message: string, at = path) =>
      problems.push({ path: at, keyword, message });

    if (typeof schema.$ref === 'string') {
      problems.push(...this.validate(resolve(this.root, schema.$ref), value, path));
    }

    if (schema.type !== undefined) {
      const types = (Array.isArray(schema.type) ? schema.type : [schema.type]) as string[];
      if (!types.some((t) => hasType(value, t))) {
        fail('type', `Must be ${types.map(article).join(' or ')}`);
        // The other keywords would only repeat that the value is of the wrong type.
        return problems;
      }
    }
    if (Array.isArray(schema.enum) && !schema.enum.some((v) => equal(v, value))) {
      fail('enum', `Must be one of ${schema.enum.map(show).join(', ')}`);
    }
    if ('const' in schema && !equal(schema.const, value)) {
      fail('const', `Must be ${show(schema.const)}`);
    }

    if (typeof value === 'string') this.string(schema, value, fail);
    if (typeof value === 'number') this.number(schema, value, fail);
    if (Array.isArray(value)) problems.push(...this.array(schema, value, path, fail));
    if (isObject(value)) problems.push(...this.object(schema, value, path, fail));

    for (const sub of (schema.allOf ?? []) as JsonSchema[]) {
      problems.push(...this.validate(sub, value, path));
    }
    if (Array.isArray(schema.anyOf)) {
      const matches = (schema.anyOf as JsonSchema[]).filter(
        (sub) => this.validate(sub, value, path).length === 0,
      );
      if (matches.length === 0) fail('anyOf', 'Must match one of the schemas in anyOf');
    }
    if (Array.isArray(schema.oneOf)) {
      const matches = (schema.oneOf as JsonSchema[]).filter(
        (sub) => this.validate(sub, value, path).length === 0,
      );
      if (matches.length === 0) fail('oneOf', 'Must match one of the schemas in oneOf');
      if (matches.length > 1) fail('oneOf', 'Must match only one of the schemas in oneOf');
    }
    if (schema.not !== undefined && this.validate(schema.not as JsonSchema, value, path).length === 0) {
      fail('not', "Isn't allowed");
    }
    if (schema.if !== undefined) {
      const branch =
        this.validate(schema.if as JsonSchema, value, path).length === 0 ? schema.then : schema.else;
      if (branch !== undefined) problems.push(...this.validate(branch as JsonSchema, value, path));
    }
    return problems;
  }

  private string(
    schema: SchemaObject,
    value: string,
    fail: (keyword: string, message: string) => void,
  ): void {
    const length = [...value].length;
    if (typeof schema.minLength === 'number' && length < schema.minLength) {
      fail('minLength', `Must be at least ${plural(schema.minLength, 'character')}`);
    }
    if (typeof schema.maxLength === 'number' && length > schema.maxLength) {
      fail('maxLength', `Must be at most ${plural(schema.maxLength, 'character')}`);
    }
    if (typeof schema.pattern === 'string') {
      const pattern = compile(schema.pattern);
      if (!pattern) fail('pattern', `The schema's pattern ${schema.pattern} isn't a regular expression`);
      else if (!pattern.test(value)) fail('pattern', `Must match the pattern ${schema.pattern}`);
    }
    if (schema.format === 'regex') {
      try {
        // Without flags, as the widgets compile the expressions they're given.
        new RegExp(value);
      } catch {
        fail('format', 'Must be a regular expression');
      }
    }
  }

  private number(
    schema: SchemaObject,
    value: number,
    fail: (keyword: string, message: string) => void,
  ): void {
    const bound = (keyword: string) =>
      typeof schema[keyword] === 'number' ? schema[keyword] : undefined;
    const minimum = bound('minimum');
    const maximum = bound('maximum');
    const exclusiveMinimum = bound('exclusiveMinimum');
    const exclusiveMaximum = bound('exclusiveMaximum');
    const multipleOf = bound('multipleOf');
    if (minimum !== undefined && value < minimum) fail('minimum', `Must be at least ${minimum}`);
    if (maximum !== undefined && value > maximum) fail('maximum', `Must be at most ${maximum}`);
    if (exclusiveMinimum !== undefined && value <= exclusiveMinimum) {
      fail('exclusiveMinimum', `Must be more than ${exclusiveMinimum}`);
    }
    if (exclusiveMaximum !== undefined && value >= exclusiveMaximum) {
      fail('exclusiveMaximum', `Must be less than ${exclusiveMaximum}`);
    }
    if (multipleOf !== undefined) {
      const quotient = value / multipleOf;
      if (Math.abs(quotient - Math.round(quotient)) > 1e-9) {
        fail('multipleOf', `Must be a multiple of ${multipleOf}`);
      }
    }
  }

  private array(
    schema: SchemaObject,
    value: unknown[],
    path: string,
    fail: (keyword: string, message: string) => void,
  ): SchemaProblem[] {
    const problems: SchemaProblem[] = [];
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      fail('minItems', `Must have at least ${plural(schema.minItems, 'item')}`);
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      fail('maxItems', `Must have at most ${plural(schema.maxItems, 'item')}`);
    }
    if (
      schema.uniqueItems === true &&
      value.some((v, i) => value.slice(0, i).some((w) => equal(v, w)))
    ) {
      fail('uniqueItems', 'Must not have the same item twice');
    }
    const prefix = (Array.isArray(schema.prefixItems) ? schema.prefixItems : []) as JsonSchema[];
    value.forEach((item, i) => {
      const sub = i < prefix.length ? prefix[i] : (schema.items as JsonSchema | undefined);
      if (sub !== undefined) problems.push(...this.validate(sub, item, pointer(path, i)));
    });
    return problems;
  }

  private object(
    schema: SchemaObject,
    value: Record<string, unknown>,
    path: string,
    fail: (keyword: string, message: string) => void,
  ): SchemaProblem[] {
    const problems: SchemaProblem[] = [];
    const properties = (isObject(schema.properties) ? schema.properties : {}) as Record<
      string,
      JsonSchema
    >;
    for (const name of (Array.isArray(schema.required) ? schema.required : []) as string[]) {
      if (!Object.hasOwn(value, name)) fail('required', `Must have the property ${show(name)}`);
    }
    for (const [name, v] of Object.entries(value)) {
      const sub = Object.hasOwn(properties, name)
        ? properties[name]
        : (schema.additionalProperties as JsonSchema | undefined);
      if (sub === false && !Object.hasOwn(properties, name)) {
        problems.push({
          path: pointer(path, name),
          keyword: 'additionalProperties',
          message: "Isn't a known property",
        });
      } else if (sub !== undefined) {
        problems.push(...this.validate(sub, v, pointer(path, name)));
      }
    }
    return problems;
  }
}
