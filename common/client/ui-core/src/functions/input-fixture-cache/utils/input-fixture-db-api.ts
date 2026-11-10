import type { NamedVariable } from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { db } from '../models/input-fixture-db.ts';
import { makeHash } from './hash-utils.ts';

export async function saveFixture(
  fnId: string,
  values: NamedVariable[]
): Promise<string> {
  const hash = await makeHash(values);
  const now = Date.now();

  await db.fixtures.put({
    functionId: fnId,
    hash,
    timestamp: now,
    values,
  });

  return hash;
}

// un-comment when adding the ability to select saved data on func page
// export function getFixturesForFn(fnId: string) {
//   return db.fixtures.where('functionId').equals(fnId).sortBy('timestamp');
// }

const STALE_MS = 10 * 24 * 60 * 60 * 1000;

export async function loadFixture(
  fnId: string,
  hash: string
): Promise<NamedVariable[] | null> {
  const entry = await db.fixtures.get([fnId, hash]);
  if (!entry) return null;

  // update timestamp to “refresh” it, where the browser lets it: a write it refuses, as when its
  // storage is full, leaves the inputs read all the same
  await db.fixtures
    .update([fnId, hash], { timestamp: Date.now() })
    .catch(() => undefined);
  return entry.values;
}

export async function clearStaleFixtures() {
  const cutoff = Date.now() - STALE_MS;

  const staleKeys = await db.fixtures
    .where('timestamp')
    .below(cutoff)
    .primaryKeys();

  await db.fixtures.bulkDelete(staleKeys as [string, string][]);
}
