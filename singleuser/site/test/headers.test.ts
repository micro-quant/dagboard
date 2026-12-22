// The site's headers on `vite dev` and `vite preview`, on a page, the stylesheet and a
// brand file, and with what a build that counts page views adds.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, createServer, preview } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { siteConfig } from '../vite.config.ts';
import { devHeaders, HEADERS, siteHeaders } from '../vite/headers.ts';
import { RETURNING_SCRIPT_HASH } from '../vite/landing.ts';
import { IN_APP_ASSETS } from '../vite/pages.ts';

const SERVER = { port: 0, host: '127.0.0.1' };

let out: string;

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'site-headers-'));
  await build({ ...siteConfig({ outDir: out }), configFile: false, logLevel: 'silent' });
});

afterAll(() => rmSync(out, { recursive: true, force: true }));

/** The page's own files: its stylesheet and the light logo, as the page names them. */
function loads(html: string): string[] {
  const css = /<link rel="stylesheet"[^>]* href="([^"]+)"/.exec(html)?.[1];
  const logo = /<img src="([^"]+)"/.exec(html)?.[1];
  expect(css).toBeDefined();
  expect(logo).toBeDefined();
  return [css!, logo!];
}

describe('the headers', () => {
  it("are sent by vite preview on every file, as the app's host serves them", async () => {
    const server = await preview({ ...siteConfig({ outDir: out }), configFile: false, logLevel: 'silent', preview: SERVER });
    try {
      const url = server.resolvedUrls!.local[0]!;
      const page = await fetch(`${url}legal/privacy/`);
      expect(page.status).toBe(200);
      const files = loads(await page.text());
      expect(files.every((file) => file.startsWith(`/${IN_APP_ASSETS}`))).toBe(true);
      for (const response of [page, ...(await Promise.all(files.map((file) => fetch(new URL(file, url)))))]) {
        expect(response.status, response.url).toBe(200);
        expect(response.headers.get('content-security-policy'), response.url).toBe(
          "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; " +
            `frame-src https://app.termly.io; script-src 'self' ${RETURNING_SCRIPT_HASH}`,
        );
        expect(response.headers.get('x-content-type-options'), response.url).toBe('nosniff');
        expect(response.headers.get('cross-origin-opener-policy'), response.url).toBeNull();
        expect(response.headers.get('cross-origin-embedder-policy'), response.url).toBeNull();
      }
      expect(HEADERS['Content-Security-Policy']).toBe(page.headers.get('content-security-policy'));
    } finally {
      await server.close();
    }
  });

  it("are sent by vite dev, with what Vite's client needs and a nonce on its script", async () => {
    const server = await createServer({ ...siteConfig(), configFile: false, logLevel: 'silent', server: SERVER });
    await server.listen();
    try {
      const url = server.resolvedUrls!.local[0]!;
      const page = await fetch(`${url}docs/`);
      const html = await page.text();
      const policy = page.headers.get('content-security-policy')!;
      const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
      expect(nonce).toBeDefined();
      const host = new URL(url).host;
      expect(policy).toBe(
        `default-src 'none'; style-src 'self' 'nonce-${nonce}'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; ` +
          `frame-ancestors 'none'; frame-src https://app.termly.io; script-src 'self' ${RETURNING_SCRIPT_HASH} 'nonce-${nonce}'; ` +
          `connect-src 'self' ws://${host} wss://${host}`,
      );
      expect(html).toContain(`<script type="module" src="/@vite/client" nonce="${nonce}"></script>`);
      for (const file of loads(html)) {
        const response = await fetch(new URL(file, url));
        expect(response.status, file).toBe(200);
        expect(response.headers.get('content-security-policy'), file).toBe(policy);
        expect(response.headers.get('x-content-type-options'), file).toBe('nosniff');
      }
    } finally {
      await server.close();
    }
  });

  it('add only Plausible when the build counts page views', async () => {
    const policy =
      "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; " +
      `frame-src https://app.termly.io; script-src 'self' ${RETURNING_SCRIPT_HASH}; connect-src https://plausible.io`;
    expect(siteHeaders(true)).toEqual({ 'Content-Security-Policy': policy, 'X-Content-Type-Options': 'nosniff' });
    expect(siteHeaders(false)).toEqual(HEADERS);
    expect(devHeaders('n0nce', 'localhost:5173', true)['Content-Security-Policy']).toContain(
      "connect-src 'self' ws://localhost:5173 wss://localhost:5173 https://plausible.io",
    );
    const server = await preview({ ...siteConfig({ outDir: out, plausible: 'dagboard.ai' }), configFile: false, logLevel: 'silent', preview: SERVER });
    try {
      const page = await fetch(`${server.resolvedUrls!.local[0]!}legal/privacy/`);
      expect(page.headers.get('content-security-policy')).toBe(policy);
    } finally {
      await server.close();
    }
  });
});
