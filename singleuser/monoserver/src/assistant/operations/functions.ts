// The runs of the operations on bricks: the runtime environments, and the functions the model
// lists, writes, checks, reads and calls, and the probe brick it runs on a URL.

import { fromJson, toJson, type JsonValue } from '@bufbuild/protobuf';
import { probeUrlCode, type OperationName } from '@microquant/contracts/ai';
import { FunctionInfoSchema, FunctionResponseSchema, FunctionsMetadataSchema } from '@microquant/contracts/shared/faasd';
import { RuntimeDescriptorSchema } from '@microquant/contracts/shared/runtime';
import { ValueMapSchema } from '@microquant/contracts/shared/wire_types';
import { messageOf } from '../../errors.ts';
import { requiredArg, runtimeArg, stringArg, type Args } from './args.ts';
import type { OperationResult } from '../operations.ts';
import { compact, message, type Call, type Run } from './run.ts';

/**
 * The languages the assistant writes bricks in: Python, until its instructions cover R,
 * so the model sees no other runtime and the app's R runtime stays the user's.
 */
export const ASSISTANT_LANGUAGES: readonly string[] = ['python'];

export const FUNCTION_RUNS = {
  list_runtime_environments: async (_, call, org) => {
    const { items = [] } = (await call('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironmentDetails', { org, bucket: '*', name: '*' })) as {
      items?: JsonValue[];
    };
    // Read as a RuntimeDescriptor, each environment keeps its id, language, version and packages
    // only: never a multi-user environment's variables or auth tokens
    const environments = items
      .map((item) => message(RuntimeDescriptorSchema, item))
      .filter(({ language }) => ASSISTANT_LANGUAGES.includes(language))
      .map((environment) => toJson(RuntimeDescriptorSchema, environment));
    return { output: JSON.stringify({ items: environments }) };
  },

  create_function: (args, call) => saveFunction(args, call, { replace: false }),

  list_functions: async (_, call, org) => {
    const metadata = message(FunctionsMetadataSchema, await call('mq.faasd.FunctionService/ListFunctions', { org, query: '.*', queryIsRegex: true }));
    // Input fixtures can be large, and the model doesn't need them
    for (const item of Object.values(metadata.items)) {
      for (const input of item.inputs) {
        if (input.spec !== undefined) {
          input.spec.fixture = undefined;
        }
      }
    }
    return { output: compact(FunctionsMetadataSchema, metadata) };
  },

  validate_function_syntax: async (args, call) => {
    const functionId = requiredArg(args, 'function_id');
    const code = requiredArg(args, 'code');
    try {
      await call('mq.faasd.FunctionService/ValidateSyntax', { functionId, code });
    } catch (err) {
      throw new Error(`function syntax validation failed: ${messageOf(err)}`, { cause: err });
    }
    return { output: JSON.stringify({ status: 'valid', function_id: functionId }) };
  },

  get_function: async (args, call) => {
    const functionId = requiredArg(args, 'function_id');
    return { output: compact(FunctionInfoSchema, message(FunctionInfoSchema, await call('mq.faasd.FunctionService/GetFunction', { functionId }))) };
  },

  call_function: async (args, call) => {
    const functionId = requiredArg(args, 'function_id');
    let inputs: JsonValue;
    try {
      inputs = toJson(ValueMapSchema, fromJson(ValueMapSchema, JSON.parse(stringArg(args, 'inputs_json')) as JsonValue));
    } catch {
      throw new Error('invalid inputs_json; pass an mq.wire_types.ValueMap as protobuf JSON');
    }
    // A brick that raises still answers OK, with its error and logs
    const response = await call('mq.faasd.FunctionService/Compute', { functionId, inputs, withStdouterr: true });
    return { output: compact(FunctionResponseSchema, message(FunctionResponseSchema, response)) };
  },

  // The probe brick, run on the url in the runtime the model names: its one output is the
  // JSON the operation returns, and its error the reason it refused the URL
  probe_url: async (args, call) => {
    const url = requiredArg(args, 'url');
    const runtimeEnvId = runtimeArg(args);
    const inputs = { items: [{ name: 'url', value: { scalar: { string: url } } }] };
    const response = message(
      FunctionResponseSchema,
      await call('mq.faasd.FunctionService/ComputeCode', { runtimeEnvId, code: probeUrlCode, inputs, withStdouterr: false }),
    );
    if (response.union.case === 'error') {
      throw new Error(response.union.value.message);
    }
    const outputs = response.union.case === 'outputs' ? response.union.value : undefined;
    const value = outputs?.items[0]?.value?.union;
    const scalar = value?.case === 'scalar' ? value.value.union : undefined;
    if (scalar?.case !== 'string') {
      throw new Error("the probe didn't answer");
    }
    return { output: scalar.value };
  },
} satisfies Partial<Record<OperationName, Run>>;

/**
 * create_function's run: the brick `args` give, saved as the user's own, `_private/<name>`. With
 * `replace`, it saves in place of the brick of that name, which only build_dagboard asks for, for
 * a brick its import made, and answers status replaced; without it, it refuses a name taken.
 */
export async function saveFunction(args: Args, call: Call, { replace }: { replace: boolean }): Promise<OperationResult> {
  const name = stringArg(args, 'name');
  const code = stringArg(args, 'code');
  const runtimeEnvId = runtimeArg(args);
  const functionId = `_private/${name}`;
  try {
    await call('mq.faasd.FunctionService/SaveTmpFunction', {
      disallowOverwrite: !replace,
      functionCode: { functionId, code, runtimeEnvId },
    });
  } catch (err) {
    throw new Error(`failed to save function: ${messageOf(err)}`, { cause: err });
  }
  return { output: JSON.stringify({ status: replace ? 'replaced' : 'created', function_id: functionId }), operation: { type: 'create_function', id: functionId } };
}

/**
 * The runtime of list_runtime_environments' answer `output`, as the model reads it, that lists
 * pandas, or else its first, which the import's conversion gives the loaders it writes, and
 * build_dagboard a brick of no runtime; undefined when it lists none.
 */
export function pandasRuntime(output: string): string | undefined {
  const { items = [] } = JSON.parse(output) as { items?: { runtime?: string; dependencies?: { name?: string }[] }[] };
  return (items.find(({ dependencies = [] }) => dependencies.some(({ name }) => name?.toLowerCase() === 'pandas')) ?? items[0])?.runtime;
}
