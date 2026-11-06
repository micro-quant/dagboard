// What a window asks the Service Worker, and which window asks it.

import { expect, it } from 'vitest';
import { requestType, sourceId } from '../../src/service-worker/messages.ts';

it('reads the two requests, and nothing else', () => {
  expect(requestType({ type: 'mq-release:status' })).toBe('mq-release:status');
  expect(requestType({ type: 'mq-release:check' })).toBe('mq-release:check');
  expect(requestType({ type: 'mq-release:ready' })).toBeUndefined();
  expect(requestType({})).toBeUndefined();
  expect(requestType(null)).toBeUndefined();
  expect(requestType('mq-release:status')).toBeUndefined();
});

it("names the asking client by its source's id, or '' without one", () => {
  expect(sourceId({ id: 'window-1' })).toBe('window-1');
  expect(sourceId({ id: 1 })).toBe('');
  expect(sourceId(null)).toBe('');
  expect(sourceId(undefined)).toBe('');
});
