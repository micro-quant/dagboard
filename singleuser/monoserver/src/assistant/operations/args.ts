// The model's arguments to the operations, read as the gateway's calls take them: its strings, the
// runtime environment and the dagboard resource ID it names, and the dagboard it writes as JSON.

import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import type { DAG } from '@microquant/contracts/shared/dag';
import { DagboardSchema, type Dagboard } from '@microquant/contracts/shared/dagboard';

export const DAGBOARD = 'mq.dagboard.Dagboard';

export type Args = Record<string, unknown>;

export function stringArg(args: Args, name: string): string {
  const value = args[name] ?? '';
  if (typeof value !== 'string') {
    throw new Error(`${name} must be a string`);
  }
  return value;
}

/** A flag the model may leave out or pass as null, which then reads as false. */
export function booleanArg(args: Args, name: string): boolean {
  const value = args[name] ?? false;
  if (typeof value !== 'boolean') {
    throw new Error(`${name} must be true, false or null`);
  }
  return value;
}

/** A string the model may leave out, or pass as null or empty, which then reads as undefined. */
export function optionalArg(args: Args, name: string): string | undefined {
  const value = args[name] ?? '';
  if (typeof value !== 'string') {
    throw new Error(`${name} must be a string, or null`);
  }
  return value.trim() === '' ? undefined : value;
}

export function requiredArg(args: Args, name: string): string {
  const value = stringArg(args, name);
  if (value.trim() === '') {
    throw new Error(`${name} is required`);
  }
  return value;
}

/** The runtime environment that `runtime`, `<org>.<bucket>/<name>`, names. */
export function runtimeArg(args: Args): { org: string; bucket: string; name: string } {
  const [orgAndBucket, name] = splitOnce(stringArg(args, 'runtime'), '/');
  const [org, bucket] = splitOnce(orgAndBucket, '.');
  if (name === undefined || bucket === undefined) {
    throw new Error("invalid runtime format; expected '<org.bucket>/<env>'");
  }
  return { org, bucket, name };
}

/** A dagboard's resource ID, mq.dagboard.Dagboard/<org>/<bucket>/<object-id>, as corelib's objects.StringToResourceID reads it. */
export function resourceId(id: string): { org: string; bucket: string; objectId: string } {
  // A published source's bucket is its namespace, a repo's URI, such as `github.com/acme/rates`
  const [type, org, ...rest] = id.split('/');
  const objectId = rest.pop();
  const bucket = rest.join('/');
  if (type !== DAGBOARD || !org || !objectId || rest.length === 0 || rest.some((part) => part === '')) {
    throw new Error('invalid dagboard resource ID');
  }
  return { org, bucket, objectId };
}

export function dagboardArg(args: Args): Dagboard {
  try {
    return fromJson(DagboardSchema, JSON.parse(stringArg(args, 'dagboard_json')) as JsonValue, { ignoreUnknownFields: true });
  } catch {
    throw new Error('invalid dagboard JSON');
  }
}

export function dagOf(dagboard: Dagboard): DAG {
  if (dagboard.dag === undefined) {
    throw new Error('dagboard does not contain a dag');
  }
  return dagboard.dag;
}

// The text before and after the first `separator`, as Go's strings.SplitN(s, separator, 2)
function splitOnce(text: string, separator: string): [string, string | undefined] {
  const at = text.indexOf(separator);
  return at < 0 ? [text, undefined] : [text.slice(0, at), text.slice(at + separator.length)];
}
