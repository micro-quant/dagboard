// A runtime worker's methods: the monoserver runs each brick in a worker
// that hosts one runtime, such as the Pyodide host (singleuser/workers/pyodide-host). The worker
// serves faasd-worker's four WorkerService methods for bricks over the postMessage RPC (rpc.ts),
// with the shared messages of faasd.proto in binary protobuf: each body and answer is a
// Uint8Array, which postMessage copies as it is. A failed call rejects with faasd-worker's code.
// Before them, the monoserver calls Start, the single-user edition's own method, with no proto,
// in the `singleuser.` package as the Bundles methods are. A Python worker also serves the
// analyser's methods, with no proto either: AnalyzeCode and ReadCode for code, which
// read a file of a project's zip too, AnalyzeProject, the zip's overview, AnalyzeSheet,
// ReadSheet and SheetTables for an Excel workbook, SplitModule and JoinModule, which split one
// module into bricks and a dagboard's plan and write it back, and ScanCode, the static checks of code
// from outside the workspace. Every worker also serves PutDataFiles, which gives it the
// workspace's data files that a brick reads.
//
// Both ends are here because the monoserver and the workers may share only the contracts.

// The declarations are in runtime-worker/, one module per area, and re-exported here:
// faasd-worker's four methods for bricks in bricks.ts; Start, Interrupt and what Start gives a
// worker in start.ts; the analyser's methods and their shapes in analysis.ts; ScanCode in scan.ts;
// PutDataFiles in data-files.ts; and both ends of the spawner port in spawner.ts.

export { WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, WORKER_EXTRACT_TMP_FN_METADATA, WORKER_METHODS, WORKER_VALIDATE_SYNTAX } from './runtime-worker/bricks.ts';
export {
  INTERRUPT_RUNTIME_WORKER, SIGINT, START_RUNTIME_WORKER, type PackageFile, type RLibrary, type StartRuntimeWorker,
} from './runtime-worker/start.ts';
export {
  ANALYZE_CODE, ANALYZE_PROJECT, ANALYZE_SHEET, CODE_METHODS, JOIN_MODULE, READ_CODE, READ_SHEET, SHEET_TABLES, SPLIT_MODULE, type CodeFile, type CodeStep,
  type CodeSteps, type ModuleJoin, type ModuleSplit, type PlanBrick, type PlanCall, type PlanNode, type PlanValue, type SheetCell, type SheetCells, type SheetTable,
} from './runtime-worker/analysis.ts';
export { SCAN_CODE, type ScanFiles } from './runtime-worker/scan.ts';
export { PUT_DATA_FILES, type DataFileBytes, type DataFiles } from './runtime-worker/data-files.ts';
export {
  RuntimeSpawner, startRuntimeWorkers, type RuntimeSpawnerOptions, type RuntimeWorker, type SpawnerExit, type SpawnerMessage, type SpawnOptions, type TransferEndpoint,
  type WindowWorker,
} from './runtime-worker/spawner.ts';
