// The API check of the default library's releases: whether each brick a release
// changed broke its API, or only grew it, since the previous release, by brick-api.ts's
// releaseApiCheck. The libraries' repos' release scripts run it, from a checkout of this
// workspace, to choose each next semver release:
//
//   node --experimental-strip-types build/release-api.ts < bricks.json
//
// It reads {<brick id>: {before, after}}, each brick's metadata at the previous release and now, as
// bridge_core.library describes it, with after null for a brick that went away, and writes
// {<brick id>: 'breaking' | 'compatible' | 'same'}. An R brick comes as {language: 'r', before,
// after}, its code, whose roxygen tags describeBrick reads as the app's build does.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { releaseApiCheck, sameApi } from '@microquant/model/dashboards/utils/brick-api';
import { describeBrick } from '@microquant/r-bridge/library';

/** How a brick's API changed: it broke, so the release is a major one; it only grew; or not at all. */
type ApiChange = 'breaking' | 'compatible' | 'same';

/** A brick's metadata at the previous release and now, or null now when it went away. */
interface BrickApis {
  before: FunctionMetadataJson;
  after: FunctionMetadataJson | null;
}

/** An R brick's code at the previous release and now, or null now when it went away. */
interface RBrickCode {
  language: 'r';
  before: string;
  after: string | null;
}

/** An R brick's metadata, from its code's roxygen tags. */
const describeR = (code: string): FunctionMetadataJson => describeBrick(code) as FunctionMetadataJson;

/** How a brick's API changed from `before` to `after`. */
export function apiChange(apis: BrickApis | RBrickCode): ApiChange {
  const { before, after } = 'language' in apis
    ? { before: describeR(apis.before), after: apis.after === null ? null : describeR(apis.after) }
    : apis;
  const check = releaseApiCheck(before, after ?? undefined);
  if (check.apiChanged) return 'breaking';
  return sameApi(check.compatible) ? 'same' : 'compatible';
}

/** How each brick's API changed, by brick id. */
export function apiChanges(bricks: Readonly<Record<string, BrickApis | RBrickCode>>): Record<string, ApiChange> {
  return Object.fromEntries(Object.entries(bricks).map(([id, apis]) => {
    try {
      return [id, apiChange(apis)];
    } catch (err) {
      throw new Error(`${id}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(`${JSON.stringify(apiChanges(JSON.parse(readFileSync(0, 'utf8')) as Record<string, BrickApis | RBrickCode>))}\n`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
