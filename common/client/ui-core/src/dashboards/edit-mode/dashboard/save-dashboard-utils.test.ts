import {
  READ_ONLY_SOURCE,
  SOURCES_ERROR_DOMAIN,
} from '@microquant/contracts/sources';
import {
  BROWSER_STORAGE_ERROR_DOMAIN,
  STORAGE_FULL,
} from '@microquant/contracts/storage';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DagboardRepository } from '@microquant/api-core';

import {
  dagboardNameError,
  hasDagboard,
  notifySaveFailure,
} from './save-dashboard-utils.ts';

vi.mock('@microquant/ui-kit/core/utils/notification-utils.tsx', () => ({
  notifyError: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
});

/** What `DagboardRepository.put` rejects with when the gateway refuses the save. */
function refusal(code: number, message: string, status: number) {
  return new Response(JSON.stringify({ code, message, details: [] }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('dagboardNameError', () => {
  it.each([
    'Café',
    'Prévisions',
    'Übersicht',
    'Año 2025',
    'Ελλάδα',
    '東京 2',
    "Growth by child with R's nlme",
    "Regression with R's glm",
    'Premier League 2023-24',
    'CO2 at Mauna Loa',
    'Prices (daily), v2.1',
    'A-B test',
    'snake_case',
    '  Padded  ',
    '売'.repeat(26),
  ])('takes %j', (name) => {
    expect(dagboardNameError(name)).toBeNull();
  });

  it.each([
    ['a', 'Name must have at least 2 letters'],
    [' a ', 'Name must have at least 2 letters'],
    ['_draft', 'Name must not start with underscore'],
    ...['/', '\\', ':', '*', '?', '"', '<', '>', '|', '\t', '\n'].map(
      (char): [string, string] => [
        `Prices${char}2025`,
        'Name can\'t contain any of these: / \\ : * ? " < > |',
      ]
    ),
    ['.hidden', "Name can't start or end with a period"],
    ['..', "Name can't start or end with a period"],
    ['Prices.', "Name can't start or end with a period"],
    ...['CON', 'nul', 'Com1', 'LPT9', 'aux.txt'].map(
      (name): [string, string] => [
        name,
        "Name can't be one Windows keeps for devices, such as CON or NUL",
      ]
    ),
    // Its results' file name would be over 255 bytes
    ['売'.repeat(27), 'Name is too long'],
    ['Анализ продаж по регионам за третий квартал года', 'Name is too long'],
  ])('refuses %j: %s', (name, message) => {
    expect(dagboardNameError(name)).toBe(message);
  });

  it('takes a name that only starts like a device', () => {
    expect(dagboardNameError('Console')).toBeNull();
    expect(dagboardNameError('COM10')).toBeNull();
  });
});

describe('notifySaveFailure', () => {
  it.each([
    ['PERMISSION_DENIED', 7, "Cannot access bucket 'shared'", 403],
    ['NOT_FOUND', 5, 'Missing User', 404],
  ])(
    'tells the user they may not write the bucket on %s',
    async (_, code, message, status) => {
      await notifySaveFailure(refusal(code, message, status));

      expect(vi.mocked(notifyError).mock.calls).toEqual([
        [
          "Couldn't save the dagboard",
          'No permission to save in this bucket.',
        ],
      ]);
    }
  );

  it("says why a read-only source refused it, as the backend says", async () => {
    const message =
      'Rates is read-only: save a copy to a source the app may write to';
    await notifySaveFailure(
      new Response(
        JSON.stringify({
          code: 9,
          message,
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              reason: READ_ONLY_SOURCE,
              domain: SOURCES_ERROR_DOMAIN,
              metadata: { source: 'rates' },
            },
          ],
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    );

    expect(vi.mocked(notifyError).mock.calls).toEqual([
      ["The dagboard's source is read-only", message],
    ]);
  });

  it('says the browser has run out of storage for the site, and what frees space', async () => {
    await notifySaveFailure(
      new Response(
        JSON.stringify({
          code: 8,
          message: '',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              reason: STORAGE_FULL,
              domain: BROWSER_STORAGE_ERROR_DOMAIN,
              metadata: {},
            },
          ],
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      )
    );

    expect(vi.mocked(notifyError).mock.calls).toEqual([
      [
        "Couldn't save the dagboard",
        'The browser has run out of storage for this site. Free up space on the device, or use a normal window instead of a private one, then try again.',
      ],
    ]);
  });

  it('reports any other failure as a server side error', async () => {
    await notifySaveFailure(refusal(13, 'boom', 500));

    expect(vi.mocked(notifyError).mock.calls).toEqual([
      [
        "Couldn't save the dagboard",
        'Try again.',
      ],
    ]);
  });
});

describe('hasDagboard', () => {
  const REF = { org: 'acme', bucket: 'rates', id: 'FX' };
  const answering = (get: DagboardRepository['get']) =>
    ({ get }) as unknown as DagboardRepository;

  it("is whether the repository has it, which a NOT_FOUND says it hasn't", async () => {
    await expect(
      hasDagboard(answering(async () => ({ dagboard: { nodes: [] } as never })), REF)
    ).resolves.toBe(true);
    await expect(
      hasDagboard(answering(async () => ({ dagboard: null })), REF)
    ).resolves.toBe(false);
    await expect(
      hasDagboard(
        answering(async () => {
          throw refusal(5, 'no such object', 404);
        }),
        REF
      )
    ).resolves.toBe(false);
  });

  it('rejects as the repository does for any other failure', async () => {
    const failure = refusal(13, 'boom', 500);
    await expect(
      hasDagboard(
        answering(async () => {
          throw failure;
        }),
        REF
      )
    ).rejects.toBe(failure);
  });
});
