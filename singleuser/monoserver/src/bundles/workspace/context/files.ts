// The files an import or an update writes of a repo's dagboards and bricks, as the repo layout has
// them, the checks that need a brick's runtime before its metadata is read, and the objects a
// dagboard brought in is written as.

import { create, toJson } from '@bufbuild/protobuf';
import { DagResultsSchema } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema, type FunctionInfo } from '@microquant/contracts/shared/faasd';
import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import type { ObjectKey, SaveRequest } from '../../../store/object-store.ts';
import { DAGBOARD, previewKey, SNAPSHOT } from '../../../store/service.ts';
import { compare } from '../../files.ts';
import type { BundleDagboard } from '../../format.ts';
import { builtWithWrite } from '../../library-note.ts';
import { dgbFile, type repoBrickIds } from '../../repo.ts';
import { packAny } from './stored.ts';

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

/**
 * The objects a dagboard brought in from a bundle is written as: the dagboard, with `how` on its
 * save, its snapshot, or the deletion of the one it replaces where it has none, the deletion of the
 * picture of the dagboard it replaces, and the default library it was built with, `library`.
 */
export function dagboardWrite(
  { id, dagboard, searchMetadata, snapshot }: BundleDagboard, library: string | undefined, how: Pick<SaveRequest, 'disallowOverwrite'> = {},
): { save: SaveRequest[]; delete: ObjectKey[] } {
  const save: SaveRequest[] = [{ type: DAGBOARD, id, object: packAny(DagboardSchema, DAGBOARD, dagboard), searchMetadata, ...how }];
  const deletes: ObjectKey[] = [];
  if (snapshot === undefined) {
    deletes.push({ type: SNAPSHOT, id });
  } else {
    save.push({ type: SNAPSHOT, id, object: packAny(DagResultsSchema, SNAPSHOT, snapshot) });
  }
  deletes.push(previewKey(id));
  const built = builtWithWrite(id, library);
  return { save: [...save, ...built.save], delete: [...deletes, ...built.delete] };
}
