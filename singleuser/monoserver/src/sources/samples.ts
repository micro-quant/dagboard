// A source's sample dagboards: those its `dagboards/index.json` lists, in the default
// library's index format (the samples' repo's dagboards/README.md), which the gallery shows in a
// section of the source's. Only a dagboard the source has is a sample, and an index the app can't read lists
// none, since it's the source's author's file, not the user's.

import type { JsonValue } from '@bufbuild/protobuf';
import { dgbPath, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import type { SourceSample } from '@microquant/contracts/sources';
import { unzip } from '../bundles/files.ts';
import { isObject } from '../json.ts';

/** The samples a source's bundle lists, in its index's order, inflating only the index. */
export function bundleSamples(bundle: Uint8Array): SourceSample[] {
  const paths = new Set<string>();
  const files = unzip(bundle, (path) => {
    paths.add(path);
    return path === SAMPLES_INDEX;
  });
  const index = files.get(SAMPLES_INDEX);
  return index === undefined ? [] : readSamples(index, (id) => paths.has(dgbPath(id)));
}

/** The samples an index lists whose dagboards `has` says the source has, each once, in its order. */
export function readSamples(index: Uint8Array, has: (id: string) => boolean): SourceSample[] {
  let value: JsonValue;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(index)) as JsonValue;
  } catch {
    return [];
  }
  const listed = isObject(value) && Array.isArray(value.samples) ? value.samples : [];
  const samples = new Map<string, SourceSample>();
  for (const entry of listed) {
    if (!isObject(entry) || typeof entry.id !== 'string' || samples.has(entry.id) || !has(entry.id)) {
      continue;
    }
    const { id, line, tags, credit, licence } = entry;
    samples.set(id, {
      id, ...(typeof line === 'string' && { line }),
      ...(Array.isArray(tags) && { tags: tags.filter((tag): tag is string => typeof tag === 'string') }),
      ...(typeof credit === 'string' && { credit }), ...(typeof licence === 'string' && { licence }),
    });
  }
  return [...samples.values()];
}
