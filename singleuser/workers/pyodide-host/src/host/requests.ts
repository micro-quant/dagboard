// Each method's request to the Pyodide host, checked as it comes from the pool's port: the
// request, typed, or an INVALID_ARGUMENT that says what the method takes.

import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  CODE_METHODS, PUT_DATA_FILES, SCAN_CODE, WORKER_METHODS, type CodeFile, type DataFileBytes, type DataFiles, type PackageFile, type ScanFiles,
  type StartRuntimeWorker,
} from '@microquant/contracts/runtime-worker';

const isTexts = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.every((text) => typeof text === 'string'));

const isCodeFile = (body: unknown): body is CodeFile => {
  const { name, data, steps, member, ranges } = (body ?? {}) as Partial<CodeFile>;
  return typeof name === 'string' && data instanceof Uint8Array && isTexts(steps) && isTexts(ranges) &&
    (member === undefined || typeof member === 'string');
};

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

const isDataFiles = (body: unknown): body is DataFiles => {
  const { files, remove } = (body ?? {}) as Partial<DataFiles>;
  return Array.isArray(files) && files.every((file: Partial<DataFileBytes> | null) =>
    typeof file?.path === 'string' && file.data instanceof Uint8Array) &&
    (remove === undefined || isStrings(remove));
};

const isPackageFiles = (value: unknown): value is PackageFile[] =>
  Array.isArray(value) && value.every((file: Partial<PackageFile> | null) => typeof file?.path === 'string' && file.data instanceof Uint8Array);

const isScanFiles = (body: unknown): body is ScanFiles => {
  const { files, modules } = (body ?? {}) as Partial<ScanFiles>;
  return Array.isArray(files) &&
    files.every((file) => typeof file?.path === 'string' && typeof (file as { text?: unknown }).text === 'string') &&
    (modules === undefined || isStrings(modules));
};

/** Start's request, whose packages, where it brings them, are files with their bytes. */
export function startRequest(method: string, body: unknown): StartRuntimeWorker {
  const request = body as StartRuntimeWorker;
  if (request.packages !== undefined && !isPackageFiles(request.packages)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${method}'s packages are [{path, data}], with each file's bytes as a Uint8Array`);
  }
  return request;
}

/** PutDataFiles' request: the files to write, with their bytes, and the paths to remove. */
export function dataFilesRequest(method: string, body: unknown): DataFiles {
  if (!isDataFiles(body)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${method} takes {files: [{path, data}], remove?: [path]}, with each file's bytes as a Uint8Array`);
  }
  return body;
}

/** ScanCode's request: the files, with their text, and the modules they may import besides. */
export function scanRequest(method: string, body: unknown): ScanFiles {
  if (!isScanFiles(body)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${method} takes {files: {path, text}[], modules?}`);
  }
  return body;
}

/** The analyser's request: a file, with its bytes, and what to read of it. */
export function codeRequest(method: string, body: unknown): CodeFile {
  if (!isCodeFile(body)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${method} takes {name, data, steps?, member?, ranges?}, with the file's bytes as a Uint8Array`);
  }
  return body;
}

/** A brick's request, in binary protobuf. */
export function brickRequest(method: string, body: unknown): Uint8Array {
  if (!(body instanceof Uint8Array)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${method} takes its request in binary protobuf, as a Uint8Array`);
  }
  return body;
}

/** Whether a method is one of the analyser's, which read a file of code or a workbook. */
export const isCodeMethod = (method: string): boolean => (CODE_METHODS as readonly string[]).includes(method);

/** Whether a method is served once Start has come. */
export const isServed = (method: string): boolean =>
  isCodeMethod(method) || method === PUT_DATA_FILES || method === SCAN_CODE || (WORKER_METHODS as readonly string[]).includes(method);
