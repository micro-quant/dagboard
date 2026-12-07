// The window's part of a brick's request that carries a secret's placeholder: which secrets the
// request names, whether each may go to its host, and the request with their values in, as the
// multi-user edition's egress proxy puts them in. The hosts' frame sends the request it gives,
// and puts the placeholders back in the answer (@microquant/pyodide-host/egress).
//
// - **Hosts.** A secret goes only over HTTPS, and only to the hosts it allows, each a name or IP
//   address, or `*.` and a name, which matches one label more, with a port, 443 unless it names one.
// - **Where a value goes.** In the URL's path or query, encoded as a URL's part; in a header as it
//   is, Basic credentials decoded and encoded again; in a JSON or form body escaped as each needs,
//   and as it is in any other.
// - **Placeholders it doesn't know,** such as another browser's, go as they are.

import type { EgressRequest, EgressResolution } from '@microquant/pyodide-host/egress';
import type { SecretInfo } from './secrets.ts';

/** A secret's placeholder anywhere in a text. */
const PLACEHOLDER = /mqsec_[A-Za-z0-9]{32}/g;

/** Whether a host pattern, such as `api.example.com`, `*.example.com` or `api.example.com:8443`, allows `url`'s host. */
export function hostAllows(pattern: string, url: URL): boolean {
  let host = pattern.trim().toLowerCase();
  let port = '443';
  const bracketed = /^\[(.+)\](?::(\d+))?$/.exec(host);
  if (bracketed !== null) {
    host = bracketed[1]!;
    port = bracketed[2] ?? port;
  } else if (host.split(':').length === 2) {
    [host, port] = host.split(':') as [string, string];
  }
  const target = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  const targetPort = url.port === '' ? '443' : url.port;
  if (port !== targetPort) return false;
  if (host.startsWith('*.')) {
    const suffix = host.slice(1);
    const label = target.endsWith(suffix) ? target.slice(0, -suffix.length) : '';
    return label !== '' && !label.includes('.');
  }
  return host === target;
}

/** The placeholders that a text holds. */
const placeholdersIn = (text: string): string[] => text.match(PLACEHOLDER) ?? [];

// The credentials of a Basic Authorization header, decoded, or undefined where it isn't one
function basicCredentials(value: string): { scheme: string; decoded: string } | undefined {
  const [scheme, encoded] = value.split(' ', 2);
  if (scheme?.toLowerCase() !== 'basic' || encoded === undefined) return undefined;
  try {
    return { scheme, decoded: new TextDecoder().decode(Uint8Array.from(atob(encoded.trim()), (char) => char.charCodeAt(0))) };
  } catch {
    return undefined;
  }
}

const toBase64 = (text: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

/** The placeholders a request holds, in its URL, headers, Basic credentials and body. */
export function placeholdersOf(request: EgressRequest): Set<string> {
  const found = new Set(placeholdersIn(request.url));
  for (const [, value] of request.headers) {
    placeholdersIn(value).forEach((each) => found.add(each));
    placeholdersIn(basicCredentials(value)?.decoded ?? '').forEach((each) => found.add(each));
  }
  if (request.body !== undefined) {
    placeholdersIn(new TextDecoder('latin1').decode(request.body)).forEach((each) => found.add(each));
  }
  return found;
}

/** `value` escaped for a body of `contentType`, as the multi-user edition's proxy escapes it. */
function bodyEscape(contentType: string | undefined, value: string): string {
  const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
  if (type === 'application/json' || type.endsWith('+json')) return JSON.stringify(value).slice(1, -1);
  if (type === 'application/x-www-form-urlencoded') return encodeURIComponent(value).replace(/%20/g, '+');
  return value;
}

// `bytes` with each placeholder of `values` replaced by its value, escaped by `escape`
function replaceInBytes(bytes: Uint8Array, values: ReadonlyMap<string, string>, escape: (value: string) => string): Uint8Array {
  // Placeholders are ASCII, so the body's bytes read as Latin-1 keep their offsets
  const text = new TextDecoder('latin1').decode(bytes);
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    const value = values.get(match[0]);
    if (value === undefined) continue;
    parts.push(bytes.subarray(at, match.index), new TextEncoder().encode(escape(value)));
    at = match.index + match[0].length;
  }
  if (parts.length === 0) return bytes;
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const replaceIn = (text: string, values: ReadonlyMap<string, string>, escape: (value: string) => string = (value) => value): string =>
  text.replace(PLACEHOLDER, (placeholder) => {
    const value = values.get(placeholder);
    return value === undefined ? placeholder : escape(value);
  });

/** What resolveRequest needs: the browser's secrets, and their values, which may ask the user to unlock them. */
export interface EgressSecrets {
  list(): Promise<SecretInfo[]>;
  values(names: readonly string[]): Promise<Map<string, string>>;
}

/**
 * The request with the values of the secrets whose placeholders it holds, and the texts to put the
 * placeholders back in place of in its answer, or why it may not go: a secret over plain HTTP, or
 * to a host the secret doesn't allow. A request that holds no known placeholder goes as it is.
 */
export async function resolveRequest(request: EgressRequest, secrets: EgressSecrets): Promise<EgressResolution> {
  const found = placeholdersOf(request);
  const used = (await secrets.list()).filter(({ placeholder }) => found.has(placeholder));
  if (used.length === 0) return { request, redact: [] };
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return { error: `${request.url} isn't a URL a secret can go to` };
  }
  for (const { name, hosts } of used) {
    if (url.protocol !== 'https:') {
      return { error: `the secret ${name} goes only over HTTPS, not to ${url.protocol}//${url.host}` };
    }
    if (!hosts.some((pattern) => hostAllows(pattern, url))) {
      const allowed = hosts.length === 0 ? 'no host yet: add its allowed hosts in Settings, Environments, Secrets' : `only ${hosts.join(', ')}`;
      return { error: `the secret ${name} may go to ${allowed}, not ${url.host}` };
    }
  }
  const byName = await secrets.values(used.map(({ name }) => name));
  const values = new Map(used.flatMap(({ name, placeholder }) => (byName.has(name) ? [[placeholder, byName.get(name)!] as const] : [])));
  const contentType = request.headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1];

  const query = request.url.indexOf('?');
  const [path, rest] = query < 0 ? [request.url, ''] : [request.url.slice(0, query), request.url.slice(query)];
  const out: EgressRequest = {
    ...request,
    url: replaceIn(path, values, encodeURIComponent) + replaceIn(rest, values, encodeURIComponent),
    headers: request.headers.map(([name, value]) => {
      const basic = basicCredentials(value);
      if (basic !== undefined && placeholdersIn(basic.decoded).length > 0) {
        return [name, `${basic.scheme} ${toBase64(replaceIn(basic.decoded, values))}`];
      }
      return [name, replaceIn(value, values)];
    }),
    ...(request.body !== undefined && { body: replaceInBytes(request.body, values, (value) => bodyEscape(contentType, value)) }),
  };

  // Each value as it may show in the answer, longest first, so an escaped form goes before a part of it
  const redact = new Map<string, string>();
  for (const [placeholder, value] of values) {
    for (const form of [value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)]) {
      if (form !== '') redact.set(form, placeholder);
    }
  }
  return { request: out, redact: [...redact].sort(([a], [b]) => b.length - a.length) };
}
