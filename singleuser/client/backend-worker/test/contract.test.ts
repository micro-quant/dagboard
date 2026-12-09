// The api-core port contracts, Bundles, AssistantKey, HostTokens, Snapshots, WorkspaceStorage, CodeImport and
// CodeReview and Widgets included, with backend-worker on one end of a MessageChannel and the contracts' fake gateway
// served on the other.
// Each connection keeps the AI key and the git host tokens in a new tab of a new device, in memory, and WorkspaceStorage's
// connections have the suite's StorageManager. The connections have the widgets' package sources
// and publishers, which the app asks for only behind its flag.

import { CODE_IMPORT_CONFIRM_ABOVE, CODE_IMPORT_LIMITS, CODE_REVIEW_LIMITS, isWidgetCode } from '@microquant/api-core';
import {
  assistantKeyContract, bundlesContract, codeImportContract, codeReviewContract, describeBackendContract, FakeGateway, FakeStorageManager, hostTokensContract,
  snapshotsContract, storageContract, widgetsContract, type Connect, type StorageConnect,
} from '@microquant/api-core/contract';
import { CODE_EXTENSIONS, CONFIRM_CONVERSION_ABOVE, MAX_DATA_FILES, MAX_FILE_BYTES, TABLE_EXTENSIONS, WORKBOOK_EXTENSIONS } from '@microquant/contracts/code-import';
import { isWidgetCode as contractsWidgetCode, MAX_REVIEW_CHARACTERS, MAX_SCAN_CHARACTERS } from '@microquant/contracts/code-review';
import { Code, CONNECT, serve } from '@microquant/contracts/rpc';
import { STORAGE_STATUS } from '@microquant/contracts/storage';
import { LIST_WIDGETS } from '@microquant/contracts/widget-packages';
import { describe, expect, it, vi } from 'vitest';
import { connectWorker, createWorkerBackend, WORKER_DIDNT_START } from '../src/index.ts';
import { Device } from './storage.ts';

const connectWith: StorageConnect = (gateway, storageManager) => {
  const { port1, port2 } = new MessageChannel();
  const stop = serve(port2, gateway);
  const backend = createWorkerBackend(port1, { keyStorage: new Device().tab(), storageManager, packageSources: true });
  return {
    backend,
    close: () => {
      backend.close();
      stop();
      port2.close();
    },
  };
};

const connect: Connect = (gateway) => connectWith(gateway, null);

describeBackendContract('backend-worker', connect);

describe('backend-worker meets the single-user port contracts', () => {
  bundlesContract(connect);
  assistantKeyContract(connect);
  hostTokensContract(connect);
  snapshotsContract(connect);
  storageContract(connectWith);
  codeImportContract(connect);
  codeReviewContract(connect);
  widgetsContract(connect);
});

it("api-core's limits of a conversion are the contracts', and so is the estimate it asks above", () => {
  expect(CODE_IMPORT_LIMITS).toEqual({
    extensions: CODE_EXTENSIONS, workbookExtensions: WORKBOOK_EXTENSIONS, tableExtensions: TABLE_EXTENSIONS, maxDataFiles: MAX_DATA_FILES,
    maxFileBytes: MAX_FILE_BYTES,
  });
  expect(CODE_IMPORT_CONFIRM_ABOVE).toBe(CONFIRM_CONVERSION_ABOVE);
});

it("api-core's limits of a scan and a review are the contracts', and so is what it reads as a widget's code", () => {
  expect(CODE_REVIEW_LIMITS).toEqual({ maxScanCharacters: MAX_SCAN_CHARACTERS, maxReviewCharacters: MAX_REVIEW_CHARACTERS });
  const paths = ['widgets/Bars/widget.js', 'a.mjs', 'a.cjs', 'a.CSS', 'widget.json', 'clean.py', 'a.jsx', 'src/index.ts'];
  expect(paths.map(isWidgetCode)).toEqual(paths.map(contractsWidgetCode));
});

describe('Widgets', () => {
  it('has no package sources or publishers unless the app asks for them, and lists the packages installed either way', async () => {
    const { port1, port2 } = new MessageChannel();
    const stop = serve(port2, new FakeGateway().answer(LIST_WIDGETS, () => ({ widgets: [] })));
    const backend = createWorkerBackend(port1, { keyStorage: new Device().tab() });
    try {
      expect(backend.widgets.sources).toBeUndefined();
      expect(backend.widgets.publishers).toBeUndefined();
      await expect(backend.widgets.list()).resolves.toEqual([]);
    } finally {
      backend.close();
      stop();
      port2.close();
    }
  });
});

describe('WorkspaceStorage', () => {
  it("is the window's navigator.storage by default, looked up at each call", async () => {
    const { port1, port2 } = new MessageChannel();
    const stop = serve(port2, new FakeGateway().answer(STORAGE_STATUS, () => ({ location: 'browser' })));
    const backend = createWorkerBackend(port1, { keyStorage: new Device().tab() });
    // Node has no navigator.storage, as an insecure context
    await expect(backend.storage.status()).resolves.toEqual({ location: 'browser', persisted: false });

    const storage = new FakeStorageManager();
    vi.stubGlobal('navigator', { storage });
    try {
      await expect(backend.storage.persist()).resolves.toBe(true);
      await expect(backend.storage.status()).resolves.toMatchObject({ persisted: true });
      expect(storage.calls).toContain('persist');
    } finally {
      vi.unstubAllGlobals();
      backend.close();
      stop();
      port2.close();
    }
  });
});

describe('connectWorker', () => {
  // A worker that never serves, as one whose script didn't download, with its error listeners
  const deadWorker = () => {
    const errors: ((event: Event) => void)[] = [];
    const posted: Transferable[][] = [];
    const worker = {
      postMessage: (_: unknown, transfer: Transferable[]) => posted.push(transfer),
      addEventListener: (_: 'error', listener: (event: Event) => void) => errors.push(listener),
    };
    return { worker, fire: (event: Event) => errors.forEach((listener) => listener(event)), close: () => posted.flat().forEach((port) => (port as MessagePort).close()) };
  };

  it("fails the calls waiting on a worker whose script didn't start, and every later one, with UNAVAILABLE", async () => {
    const { worker, fire, close } = deadWorker();
    const backend = connectWorker(worker);
    const waiting = backend.dagCompute.validate({ nodes: {}, arcs: [] });
    fire(new Event('error'));
    const unavailable = { error: { code: Code.UNAVAILABLE, message: WORKER_DIDNT_START } };
    await expect(waiting).rejects.toMatchObject(unavailable);
    await expect(backend.dagCompute.validate({ nodes: {}, arcs: [] })).rejects.toMatchObject(unavailable);
    backend.close();
    close();
  });

  it('keeps calling a running worker after an uncaught error in it', async () => {
    class FakeErrorEvent extends Event {}
    vi.stubGlobal('ErrorEvent', FakeErrorEvent);
    try {
      const posted: Transferable[][] = [];
      const errors: ((event: Event) => void)[] = [];
      const backend = connectWorker({ postMessage: (_, transfer) => posted.push(transfer), addEventListener: (_, listener) => errors.push(listener) });
      const [port] = posted[0] as MessagePort[];
      const stop = serve(port, { unary: async (method) => ({ method }), stream: async function* () {} });
      errors.forEach((listener) => listener(new FakeErrorEvent('error')));
      await expect(backend.dagCompute.validate({ nodes: {}, arcs: [] })).resolves.toEqual({ method: 'mq.dag.DagService/Validate' });
      backend.close();
      stop();
      posted.flat().forEach((p) => (p as MessagePort).close());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sends the worker one end of a new channel, and calls through the other', async () => {
    const posted: { message: unknown; transfer: Transferable[] }[] = [];
    const backend = connectWorker({
      postMessage: (message, transfer) => {
        posted.push({ message, transfer });
      },
    });
    expect(posted).toHaveLength(1);
    expect(posted[0].message).toBe(CONNECT);
    const [port] = posted[0].transfer as MessagePort[];
    const stop = serve(port, {
      unary: async (method, body) => ({ method, body }),
      stream: async function* () {},
    });
    await expect(backend.dagCompute.validate({ nodes: {}, arcs: [] })).resolves.toEqual({
      method: 'mq.dag.DagService/Validate', body: { nodes: {}, arcs: [] },
    });
    backend.close();
    stop();
    port.close();
  });

  it("starts the runtime workers the monoserver asks for on the second port, passing each its port, and terminates them on close", async () => {
    const posted: Transferable[][] = [];
    // The workers the window started, with what each was posted, and whether it was terminated
    const started: { runtime: string; posted: unknown[]; terminated: boolean }[] = [];
    const backend = connectWorker({ postMessage: (_, transfer) => posted.push(transfer) }, {
      runtimes: {
        '_root.lib/pyodide': () => {
          const worker = { runtime: '_root.lib/pyodide', posted: [] as unknown[], terminated: false };
          started.push(worker);
          return {
            postMessage: (message, transfer) => worker.posted.push(message, ...transfer),
            terminate: () => {
              worker.terminated = true;
            },
            addEventListener: () => {},
          };
        },
      },
    });
    const [rpc, spawner] = posted[0] as MessagePort[];
    const runtimePort = new MessageChannel();
    const answers: unknown[] = [];
    spawner.addEventListener('message', (event) => answers.push(event.data));
    spawner.start();

    spawner.postMessage({ kind: 'spawn', id: 1, runtime: '_root.lib/pyodide' }, [runtimePort.port2]);
    spawner.postMessage({ kind: 'spawn', id: 2, runtime: '_root.lib/r' }, [new MessageChannel().port2]);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    expect(answers).toEqual([{ kind: 'exit', id: 2, message: 'the app has no worker for the runtime _root.lib/r' }]);
    expect(started).toMatchObject([{ runtime: '_root.lib/pyodide', posted: [CONNECT, expect.any(MessagePort)], terminated: false }]);

    backend.close();
    expect(started[0].terminated).toBe(true);
    [rpc, spawner, runtimePort.port1].forEach((p) => p.close());
  });
});

it("passes on what a conversion spent, with each operation and the result, and an unfinished conversion's dagboard", async () => {
  const gateway = new FakeGateway();
  const { backend, close } = connect(gateway);
  const spent = { tokens: { input: 1200, cacheRead: 40_000, cacheWrite: 3000, output: 9000 }, cost: 0.21 };
  const why = 'The conversion stopped at its spend limit of $0.20, having spent about $0.21 with your AI vendor.';
  const report = { dagboard: 'Sales', summary: `Unfinished: ${why}`, map: [], checks: [], missingPackages: [] };
  const bundle = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]);
  gateway.answerStream('singleuser.CodeImport/Convert', async function* () {
    yield { type: 'operation', agent: 'spreadsheet', operation: 'analyze_sheet', target: 'sales.xlsx', spent };
    yield { type: 'result', answer: why, bundle, report, unfinished: why, spent };
  });
  const seen: unknown[] = [];
  const result = await backend.codeImport!.convert({ code: { name: 'sales.xlsx', data: new Uint8Array([1]) }, data: [], prompt: '' }, (operation) => seen.push(operation));
  expect(seen).toEqual([{ agent: 'spreadsheet', operation: 'analyze_sheet', target: 'sales.xlsx', spent }]);
  expect(result).toEqual({ answer: why, bundle, report, unfinished: why, spent });
  close?.();
});
