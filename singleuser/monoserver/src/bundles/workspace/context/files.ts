// The files an import or an update writes of a repo's dagboards and bricks, as the repo layout has
// them, and the checks that need a brick's runtime before its metadata is read.

import { create, toJson } from '@bufbuild/protobuf';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema, type FunctionInfo } from '@microquant/contracts/shared/faasd';
import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import { compare } from '../../files.ts';
import type { BundleDagboard } from '../../format.ts';
import { dgbFile, type repoBrickIds } from '../../repo.ts';

/** The top-level Python modules that files give, by their paths, as bridge_core.scan's local_modules() reads them. */
export function topModules(paths: string[]): string[] {
  const modules = new Set<string>();
  for (const path of paths) {
    const parts = path.split('/');
    if (parts.length > 1 && parts[0] === 'src') {
      parts.shift();
    }
    const top = parts.length === 1 ? parts[0]!.replace(/\.py$/, '') : parts[0]!;
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(top)) {
      modules.add(top);
    }
  }
  return [...modules].sort(compare);
}

/** A brick with the runtime its metadata would have once read, for checks that don't read it. */
export const withRuntime = (info: FunctionInfo, runtimeEnvId: RuntimeEnvironmentId): FunctionInfo =>
  info.metadata === undefined ? create(FunctionInfoSchema, { code: info.code, metadata: { runtimeEnvId } }) : info;

/** A dagboard's file, as the repo layout writes it, or its JSON when format dgb/1 can't hold it. */
export function dgbText(dagboard: BundleDagboard, ids: ReturnType<typeof repoBrickIds>): string {
  try {
    return new TextDecoder().decode(dgbFile(dagboard, ids));
  } catch {
    return `${JSON.stringify(toJson(DagboardSchema, dagboard.dagboard), null, 2)}\n`;
  }
}
