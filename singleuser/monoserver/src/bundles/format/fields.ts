// Reading a bundle's JSON with errors that say where it is: an object's fields, a message in
// protojson, and the search metadata a manifest gives a dagboard. Each throws INVALID_ARGUMENT.

import { fromJson, type DescMessage, type JsonObject, type JsonValue, type MessageShape } from '@bufbuild/protobuf';
import type { BundleSearchMetadata } from '@microquant/contracts/bundles';
import { messageOf } from '../../errors.ts';
import { isObject } from '../../json.ts';
import { invalid } from '../files.ts';

/** A JSON object's fields, with errors that say where it is. */
export class Fields {
  private readonly json: JsonObject;
  readonly where: string;

  constructor(json: JsonValue, where: string) {
    if (!isObject(json)) {
      throw invalid(`${where} must be a JSON object`);
    }
    this.json = json;
    this.where = where;
  }

  value(name: string): JsonValue | undefined {
    return Object.hasOwn(this.json, name) ? this.json[name] : undefined;
  }

  string(name: string): string {
    const value = this.value(name);
    if (typeof value !== 'string') {
      throw invalid(`${this.where}: ${name} must be a string`);
    }
    return value;
  }

  /** A list, or none when it's absent. */
  list(name: string): JsonValue[] {
    const value = this.value(name) ?? [];
    if (!Array.isArray(value)) {
      throw invalid(`${this.where}: ${name} must be a list`);
    }
    return value;
  }

  /** Checks that the file holds what the manifest says it does. */
  sameId(id: string): void {
    const own = this.string('id');
    if (own !== id) {
      throw invalid(`${this.where} holds ${JSON.stringify(own)}, and the manifest names it as ${JSON.stringify(id)}`);
    }
  }
}

/** A message in protojson, an absent one as empty, ignoring fields this app doesn't know. */
export function readMessage<Desc extends DescMessage>(schema: Desc, json: JsonValue | undefined, where: string): MessageShape<Desc> {
  try {
    return fromJson(schema, json ?? {}, { ignoreUnknownFields: true });
  } catch (err) {
    throw invalid(`${where}: ${messageOf(err)}`);
  }
}

/** Search metadata as a manifest gives it, with both of its maps, or null without any. Throws INVALID_ARGUMENT, saying `where`, for what isn't. */
export function readSearchMetadata(json: JsonValue | undefined, where: string): BundleSearchMetadata | null {
  if (json === undefined || json === null) {
    return null;
  }
  const fields = new Fields(json, where);
  const map = <T>(name: string, read: (value: JsonValue, key: string) => T): Record<string, T> => {
    const value = fields.value(name) ?? {};
    if (!isObject(value)) {
      throw invalid(`${where}.${name} must be an object`);
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, read(item, key)]));
  };
  return {
    singleValue: map('singleValue', (value, key) => {
      if (typeof value !== 'string') {
        throw invalid(`${where}.singleValue.${key} must be a string`);
      }
      return value;
    }),
    multiValue: map('multiValue', (value, key) => {
      const items = isObject(value) ? value.items ?? [] : undefined;
      if (!Array.isArray(items) || items.some((item) => typeof item !== 'string')) {
        throw invalid(`${where}.multiValue.${key} must be {"items": [strings]}`);
      }
      return { items: items as string[] };
    }),
  };
}
