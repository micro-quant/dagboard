// The check of a download against release.json.

import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { sha256, verified } from '../../src/service-worker/verify.ts';

const body = new TextEncoder().encode('app one');
const file = { path: 'assets/app-1111.js', size: body.length, sha256: createHash('sha256').update(body).digest('hex'), immutable: true, install: true };

it('hashes in lower-case hex', async () => {
  expect(await sha256(body.slice().buffer)).toBe(file.sha256);
});

it('gives the matching body as a 200, without its encoding or length', async () => {
  const response = await verified(file, new Response(body, { status: 203, headers: { 'content-type': 'text/javascript', 'content-encoding': 'br', 'content-length': '3' } }));
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/javascript');
  expect(response.headers.has('content-encoding')).toBe(false);
  expect(response.headers.has('content-length')).toBe(false);
  expect(await response.text()).toBe('app one');
});

it('refuses a body of another size or hash', async () => {
  await expect(verified(file, new Response('app two'))).rejects.toThrow("assets/app-1111.js isn't the file release.json lists");
  await expect(verified(file, new Response('app'))).rejects.toThrow("isn't the file release.json lists");
});
