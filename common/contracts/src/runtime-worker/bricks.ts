// faasd-worker's four WorkerService methods, which a runtime worker serves for bricks once it has
// started, with the shared messages of faasd.proto in binary protobuf.

const WORKER_SERVICE = 'mq.faasd.WorkerService';

/** ComputeWorkerRequest → FunctionResponse: a library brick, `<package>.<module.path>`. */
export const WORKER_COMPUTE = `${WORKER_SERVICE}/Compute`;
/** ComputeTmpFnRequest → FunctionResponse: a temporary brick, with its code. */
export const WORKER_COMPUTE_TMP_FN = `${WORKER_SERVICE}/ComputeTmpFn`;
/** ExtractTmpFnMetadataRequest → FunctionMetadata. */
export const WORKER_EXTRACT_TMP_FN_METADATA = `${WORKER_SERVICE}/ExtractTmpFnMetadata`;
/** ExtractTmpFnMetadataRequest → google.protobuf.Empty, which is no bytes. */
export const WORKER_VALIDATE_SYNTAX = `${WORKER_SERVICE}/ValidateSyntax`;

/** The four methods, which a worker serves once it has started. */
export const WORKER_METHODS = [WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, WORKER_EXTRACT_TMP_FN_METADATA, WORKER_VALIDATE_SYNTAX] as const;
