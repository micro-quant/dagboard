// Where a request goes: the host's reserved pages, the scope, the host's own pages and a
// navigation's file.

import { describe, expect, it } from 'vitest';
import { inScope, isHostNavigation, isLandingNavigation, isReserved, pageUrl } from '../../src/service-worker/request.ts';

const origin = 'https://app.test';
const scope = 'https://app.test/base/';
const names = { origin, scopePath: '/base/' };

it("leaves the hosting layer's reserved pages, whose path's first part starts with an underscore, on the app's origin to the host", () => {
  for (const path of ['/__/auth/handler', '/__/firebase/init.json', '/_proxy/sign_out', '/_proxy/sign_out?mode=1', '/_', '/__x']) {
    expect(isReserved(new URL(`https://app.test${path}`), origin), path).toBe(true);
  }
  for (const path of ['/', '/base/__/auth/handler', '/base/_proxy/sign_out', '/bricks/_new', '/x_', '/?_proxy=1', '/%5Fproxy/sign_out']) {
    expect(isReserved(new URL(`https://app.test${path}`), origin), path).toBe(false);
  }
  expect(isReserved(new URL('https://other.test/__/auth/handler'), origin)).toBe(false);
  expect(isReserved(new URL('https://other.test/_proxy/sign_out'), origin)).toBe(false);
});

it("is in the scope only on the app's origin, under the scope's path", () => {
  expect(inScope(new URL('https://app.test/base/index.html'), origin, scope)).toBe(true);
  expect(inScope(new URL('https://app.test/other/index.html'), origin, scope)).toBe(false);
  expect(inScope(new URL('https://cdn.test/base/index.html'), origin, scope)).toBe(false);
});

describe('isHostNavigation', () => {
  it("is a navigation to one of the release's pages, by its folder's path or its index.html", () => {
    for (const path of ['docs/', 'docs', 'docs/index.html']) {
      expect(isHostNavigation(new URL(`https://app.test/base/${path}`), names, ['docs/'])).toBe(true);
    }
    expect(isHostNavigation(new URL('https://app.test/base/docs?q=1'), names, ['docs/'])).toBe(true);
  });

  it("isn't one to another page, outside the scope, or with no pages", () => {
    expect(isHostNavigation(new URL('https://app.test/base/docs/guide.html'), names, ['docs/'])).toBe(false);
    expect(isHostNavigation(new URL('https://app.test/docs/'), names, ['docs/'])).toBe(false);
    expect(isHostNavigation(new URL('https://app.test/base/docs/'), names, undefined)).toBe(false);
  });
});

describe('isLandingNavigation', () => {
  const app = 'https://app.test/base/app.html';

  it("is a navigation to the scope's root, or its index.html, in a release whose page is another file", () => {
    for (const path of ['', '?ref=x', 'index.html', '#features']) expect(isLandingNavigation(new URL(path, scope), scope, app), path).toBe(true);
    for (const path of ['~', 'dagboards/abc', 'app.html']) expect(isLandingNavigation(new URL(path, scope), scope, app), path).toBe(false);
  });

  it("isn't one in a release whose page is the root's own", () => {
    expect(isLandingNavigation(new URL(scope), scope, 'https://app.test/base/index.html')).toBe(false);
  });
});

describe('pageUrl', () => {
  const files = new Map([['https://app.test/base/index.html', 1], ['https://app.test/base/favicon.ico', 2]]);
  const indexUrl = 'https://app.test/base/index.html';

  it('opens a listed file as itself, without its query', () => {
    expect(pageUrl(new URL('https://app.test/base/favicon.ico?v=2'), files, indexUrl)).toBe('https://app.test/base/favicon.ico');
  });

  it("gives every other page the index", () => {
    expect(pageUrl(new URL('https://app.test/base/dagboards/abc#panel'), files, indexUrl)).toBe(indexUrl);
  });
});
