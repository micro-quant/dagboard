// Where a request goes: the host's reserved pages, the scope, the host's own pages and a
// navigation's file.

import { describe, expect, it } from 'vitest';
import { inScope, isHostNavigation, isProxyPage, isReserved, pageUrl } from '../../src/service-worker/request.ts';

const origin = 'https://app.test';
const scope = 'https://app.test/base/';
const names = { origin, scopePath: '/base/' };

it("leaves Firebase Hosting's reserved pages on the app's origin to the host", () => {
  expect(isReserved(new URL('https://app.test/__/auth/handler'), origin)).toBe(true);
  expect(isReserved(new URL('https://app.test/base/__/auth/handler'), origin)).toBe(false);
  expect(isReserved(new URL('https://other.test/__/auth/handler'), origin)).toBe(false);
});

it("leaves the Identity-Aware Proxy's pages on the app's origin to the proxy", () => {
  for (const path of ['/_gcp_iap/clear_login_cookie', '/?gcp-iap-mode=CLEAR_LOGIN_COOKIE', '/base/dagboards/abc?x=1&gcp-iap-mode=GCIP_SIGNOUT']) {
    expect(isProxyPage(new URL(`https://app.test${path}`), origin), path).toBe(true);
  }
  for (const path of ['/_gcp_iapx', '/base/_gcp_iap/clear_login_cookie', '/?mode=CLEAR_LOGIN_COOKIE', '/']) {
    expect(isProxyPage(new URL(`https://app.test${path}`), origin), path).toBe(false);
  }
  expect(isProxyPage(new URL('https://other.test/_gcp_iap/clear_login_cookie'), origin)).toBe(false);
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
