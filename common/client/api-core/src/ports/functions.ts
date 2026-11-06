// The bricks: the catalogue of an org's, and code that isn't saved yet.

import type {
  FunctionInfoJson, FunctionMetadataJson, FunctionResponseJson, FunctionsMetadataJson,
} from '@microquant/contracts/shared/faasd';
import type { ValueMapJson } from '@microquant/contracts/shared/wire_types';
import type { RuntimeEnvironmentId } from './runtimes.ts';

export interface FunctionCatalog {
  /** Lists the bricks in the org. */
  list(org: string): Promise<FunctionsMetadataJson>;
  /** Resolves with the brick's code and metadata. */
  get(functionId: string): Promise<FunctionInfoJson | null>;
  /**
   * Saves a temporary brick, to run in the runtime, and resolves with the metadata read from its code.
   * With `disallowOverwrite`, as a new brick's save has, it refuses with ALREADY_EXISTS where its
   * bucket has a brick with its name already.
   */
  saveTemp(functionId: string, code: string, runtimeEnvId: RuntimeEnvironmentId, options?: { disallowOverwrite?: boolean }): Promise<FunctionMetadataJson>;
  deleteTemp(functionId: string): Promise<void>;
  /** Resolves if the code parses, and rejects with the syntax error otherwise. */
  validateSyntax(functionId: string, code: string): Promise<void>;
  /** Runs the brick on the inputs. The response's logs hold what it printed to stdout and stderr. */
  run(functionId: string, inputs: ValueMapJson, signal?: AbortSignal): Promise<FunctionResponseJson>;
  /**
   * The metadata the runtime reads from code that isn't saved, such as a brick's in its editor:
   * what saveTemp would save. Nothing is stored. A backend that doesn't describe code yet
   * rejects with UNIMPLEMENTED.
   */
  describeCode(code: UnsavedCode): Promise<FunctionMetadataJson>;
  /** Runs code that isn't saved on the inputs, as run runs a saved brick, with its stdout and stderr. Nothing is stored. */
  runCode(code: UnsavedCode, inputs: ValueMapJson, signal?: AbortSignal): Promise<FunctionResponseJson>;
}

/** Code that isn't saved, in the runtime it runs in. */
export interface UnsavedCode {
  runtimeEnvId: RuntimeEnvironmentId;
  code: string;
  /** The brick it's an edit of, if any, which the backend's logs name and runCode's response carries. */
  functionId?: string;
}
