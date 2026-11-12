// A format-4 workspace's renv.json, what its R library needs of the managed environment: its
// reader and JSON Schema, and the same declaration made from an R package's DESCRIPTION, as a
// format-3 workspace's R libraries declare it.

import schemaJson from '../../schemas/renv.schema.json' with { type: 'json' };
import type { JsonSchema } from '../json-schema.ts';
import { readFormatFile, RENV_FILE, WORKSPACE_FORMAT } from './format.ts';

/** renv.json's JSON Schema (schemas/renv.schema.json). */
export const renvSchema: JsonSchema = schemaJson;

/** What an R library needs of the managed environment, as renv.json holds it. Every key but `format` is optional. */
export interface REnvironment {
  format: 4;
  /** The oldest environment release its bricks run on, such as `py-2026.10`: one release covers Python and R. Default: any. */
  release?: string;
  /** The oldest R its bricks run on, such as `>=4.4`. Default: any. */
  r?: string;
  /** The R packages its bricks load, beyond R's base packages, each `>=<version>` or `*` for any. Default: none. */
  packages?: Record<string, string>;
}

/**
 * The declaration renv.json holds, as its object: keys this reader doesn't know stay in it, so a
 * rewrite of the object keeps them. Throws NewerFormatError for a newer format, and a
 * RepoLayoutError for a file the schema refuses.
 */
export const readRenv = (content: string | Uint8Array): REnvironment =>
  readFormatFile(RENV_FILE, content, renvSchema) as unknown as REnvironment;

/** A package an R DESCRIPTION's Depends or Imports names, with the version it requires where it names one. */
export interface DescriptionRequirement {
  /** The package's name, or `R` for R itself. */
  name: string;
  /** Such as `{operator: '>=', version: '4.4'}`. Default: any version. */
  version?: { operator: string; version: string };
}

/** R's base packages, which are part of R, so renv.json doesn't list them. */
export const R_BASE_PACKAGES: readonly string[] = [
  'base', 'compiler', 'datasets', 'grDevices', 'graphics', 'grid', 'methods', 'parallel', 'splines', 'stats', 'stats4', 'tcltk', 'tools',
  'translations', 'utils',
];

/**
 * The renv.json that an R package's DESCRIPTION declares, from what its Depends and Imports
 * require, as the R bridge's declaredRequirements reads them: `R (>= x.y)` as `r`, and each other
 * package but R's base ones in `packages`, with its `>=` version as its floor, or `*` for any other
 * requirement. A DESCRIPTION has no environment release, so the result has none.
 */
export function renvOfRequirements(requirements: readonly DescriptionRequirement[]): REnvironment {
  let r: string | undefined;
  const packages: Record<string, string> = {};
  for (const { name, version } of requirements) {
    const floor = version?.operator === '>=' ? `>=${version.version}` : undefined;
    if (name === 'R') {
      if (floor !== undefined && /^>=\d+\.\d+(\.\d+)?$/u.test(floor)) r = floor;
    } else if (!R_BASE_PACKAGES.includes(name)) {
      packages[name] = floor !== undefined && /^>=[0-9][0-9.-]*$/u.test(floor) ? floor : '*';
    }
  }
  return { format: WORKSPACE_FORMAT, ...(r !== undefined && { r }), ...(Object.keys(packages).length > 0 && { packages }) };
}
