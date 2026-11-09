// The $ref keyword's references, inside the schema.

import type { JsonSchema } from './types.ts';
import { isObject } from './values.ts';

/** The schema a local $ref names, such as #/$defs/slot. */
export function resolve(root: JsonSchema, ref: string): JsonSchema {
  if (ref !== '#' && !ref.startsWith('#/')) {
    throw new Error(`$ref ${ref}: only references inside the schema, starting with #, are supported`);
  }
  let target: unknown = root;
  for (const part of ref.split('/').slice(1)) {
    const key = decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~');
    target = isObject(target) ? target[key] : undefined;
  }
  if (typeof target !== 'boolean' && !isObject(target)) throw new Error(`$ref ${ref}: not found`);
  return target;
}
