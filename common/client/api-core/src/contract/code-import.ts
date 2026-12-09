// CodeImport's contract, for a backend of the single-user edition: the conversion of a
// notebook or a Python module, or of a GitHub repo's project, singleuser.CodeImport/Convert,
// a stream of the operations the assistant runs and then its result, with the files and the bundle
// as bytes. The key's metadata
// is AssistantKey's suite's. backend-http's CodeImport converts over ai-assistant's ConvertCode
// instead, and saves, so studio tests it on its own and describeBackendContract leaves
// this suite out.

import { Code, type RpcStatus } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import type { CodeImportOperation, CodeImportRepoRequest, CodeImportRequest, CodeImportResult } from '../ports.ts';
import { aborted, harness, type Connect } from './gateway.ts';
import { failWith } from './values.ts';

// As @microquant/contracts/code-import declares it. Written out, since studio, which loads these
// suites, doesn't load that entry.
const CONVERT_CODE = 'singleuser.CodeImport/Convert';
const ESTIMATE_CONVERSION = 'singleuser.CodeImport/Estimate';

const bytes = (text: string) => new TextEncoder().encode(text);

const REQUEST: CodeImportRequest = {
  code: { name: 'report.ipynb', data: bytes('{"cells": [], "nbformat": 4}') },
  data: [{ name: 'sales.csv', data: bytes('date,units\n2024-03-01,3\n') }],
  prompt: 'One region at a time',
};

const OPERATIONS: CodeImportOperation[] = [
  { agent: 'notebook', operation: 'analyze_code', target: 'report.ipynb' },
  { agent: 'notebook', operation: 'create_function', target: '_private/weekly', error: 'line 3: invalid syntax' },
  { agent: 'notebook', operation: 'create_function', target: '_private/weekly' },
  { agent: 'coordinator', operation: 'ask_specialist', target: 'notebook' },
  { agent: 'coordinator', operation: 'save_dagboard', target: 'mq.dagboard.Dagboard/_root/_private/Report' },
];

const BUNDLE = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]);

// A backend with drafts hands over a bundle, and saves nothing. What a conversion spent, and an
// unfinished one, are the single-user backend's, which its own tests cover
const RESULT: Required<Omit<CodeImportResult, 'saved' | 'source' | 'unfinished' | 'spent'>> = {
  answer: 'The report is ready for you to review.',
  bundle: BUNDLE,
  report: {
    dagboard: 'Report',
    summary: 'The weekly units of one region.',
    map: [{ file: 'report.ipynb', step: 'load', bricks: ['_private/weekly'], widgets: ['3'], note: null }],
    checks: [
      { step: 'total', output: 0, node: '2', status: 'matched', expected: null, actual: null, note: null },
      { step: 'plot', output: 0, node: null, status: 'unchecked', expected: null, actual: null, note: 'A chart has no saved data' },
    ],
    missingPackages: ['seaborn'],
  },
};

// A repo's folder, and the result that names the commit read, as the monoserver gives it
const REPO_REQUEST: CodeImportRepoRequest = { repo: 'https://github.com/ada/sales/tree/main/report', data: [], prompt: '' };
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const REPO_RESULT = { ...RESULT, source: { repo: { host: 'github.com', path: 'ada/sales' }, ref: 'main', commit: COMMIT, folder: 'report' } };

const GAVE_UP = { answer: "The notebook reads a database this app can't reach." };

const FAILED: RpcStatus = { code: Code.RESOURCE_EXHAUSTED, message: 'The conversion stopped after 100 steps without handing you a dagboard', details: [] };

// The events the backend streams: each operation, then the result
const events = (operations: CodeImportOperation[], result?: object) => [
  ...operations.map((operation) => ({ type: 'operation', ...operation })),
  ...(result === undefined ? [] : [{ type: 'result', ...result }]),
];

async function* streamed(items: unknown[], then: () => Promise<void> | void = () => {}): AsyncGenerator<unknown> {
  yield* items;
  await then();
}

export function codeImportContract(connect: Connect): void {
  describe('CodeImport', () => {
    const setup = harness(connect);

    const connectCodeImport = () => {
      const { backend, gateway } = setup();
      expect(backend.codeImport).toBeDefined();
      return { codeImport: backend.codeImport!, gateway };
    };

    it('convert streams Convert with the files as bytes, gives each operation in order, and resolves with the result', async () => {
      const { codeImport, gateway } = connectCodeImport();
      gateway.answerStream(CONVERT_CODE, () => streamed(events(OPERATIONS, RESULT)));
      const seen: CodeImportOperation[] = [];
      const result = await codeImport.convert(REQUEST, (operation) => seen.push(operation));
      expect(seen).toEqual(OPERATIONS);
      expect(result).toEqual(RESULT);
      expect(result.bundle).toBeInstanceOf(Uint8Array);
      const [call, ...others] = gateway.calls;
      expect(others).toEqual([]);
      expect(call).toMatchObject({ method: CONVERT_CODE, body: REQUEST });
      const { code, data } = call!.body as CodeImportRequest;
      expect([code.data, ...data.map((file) => file.data)].every((file) => file instanceof Uint8Array)).toBe(true);
    });

    it("estimate calls Estimate with the files as bytes, and gives the backend's estimate, or none", async () => {
      const { codeImport, gateway } = connectCodeImport();
      expect(codeImport.estimate).toBeDefined();
      gateway.answer(ESTIMATE_CONVERSION, () => ({ low: 0.4, high: 1.2 }));
      await expect(codeImport.estimate!(REQUEST)).resolves.toEqual({ low: 0.4, high: 1.2 });
      expect(gateway.calls).toMatchObject([{ method: ESTIMATE_CONVERSION, body: REQUEST }]);
      gateway.answer(ESTIMATE_CONVERSION, () => ({}));
      await expect(codeImport.estimate!(REQUEST)).resolves.toEqual({});
    });

    it("convertRepo streams Convert with the repo's URL, and resolves with the result, which names the repo and the commit it read", async () => {
      const { codeImport, gateway } = connectCodeImport();
      expect(codeImport.convertRepo).toBeDefined();
      gateway.answerStream(CONVERT_CODE, () => streamed(events(OPERATIONS, REPO_RESULT)));
      const seen: CodeImportOperation[] = [];
      const result = await codeImport.convertRepo!(REPO_REQUEST, (operation) => seen.push(operation));
      expect(seen).toEqual(OPERATIONS);
      expect(result).toEqual({ ...RESULT, source: { repo: 'github.com/ada/sales', ref: 'main', commit: COMMIT, folder: 'report' } });
      expect(gateway.calls).toMatchObject([{ method: CONVERT_CODE, body: REPO_REQUEST }]);
    });

    it('convert resolves with the answer alone when the model gives no dagboard', async () => {
      const { codeImport, gateway } = connectCodeImport();
      gateway.answerStream(CONVERT_CODE, () => streamed(events(OPERATIONS.slice(0, 1), GAVE_UP)));
      await expect(codeImport.convert(REQUEST, () => {})).resolves.toEqual(GAVE_UP);
    });

    it('convert rejects with the google.rpc.Status of a failed conversion, after the operations before it', async () => {
      const { codeImport, gateway } = connectCodeImport();
      gateway.answerStream(CONVERT_CODE, () => streamed(events(OPERATIONS.slice(0, 2)), failWith(FAILED)));
      const seen: CodeImportOperation[] = [];
      await expect(codeImport.convert(REQUEST, (operation) => seen.push(operation))).rejects.toStrictEqual(FAILED);
      expect(seen).toEqual(OPERATIONS.slice(0, 2));
    });

    it('convert rejects with INTERNAL when the stream ends without a result', async () => {
      const { codeImport, gateway } = connectCodeImport();
      gateway.answerStream(CONVERT_CODE, () => streamed(events(OPERATIONS)));
      await expect(codeImport.convert(REQUEST, () => {})).rejects.toMatchObject({ code: Code.INTERNAL });
    });

    it('convert cancels the conversion when the signal aborts part way through, and rejects with its reason', async () => {
      const { codeImport, gateway } = connectCodeImport();
      let cancelled = false;
      gateway.answerStream(CONVERT_CODE, ({ signal }) => streamed(events(OPERATIONS.slice(0, 2)), async () => {
        await aborted(signal);
        cancelled = true;
      }));
      const controller = new AbortController();
      const reason = new Error('the user cancelled');
      const seen: CodeImportOperation[] = [];
      const converted = codeImport.convert(REQUEST, (operation) => {
        seen.push(operation);
        if (seen.length === 2) {
          controller.abort(reason);
        }
      }, controller.signal);
      await expect(converted).rejects.toBe(reason);
      expect(seen).toEqual(OPERATIONS.slice(0, 2));
      await expect.poll(() => cancelled).toBe(true);
    });

    it('convert rejects with the reason of a signal that has already aborted, and gives no operation', async () => {
      const { codeImport, gateway } = connectCodeImport();
      gateway.answerStream(CONVERT_CODE, () => streamed(events(OPERATIONS, RESULT)));
      const reason = new Error('too late');
      const seen: CodeImportOperation[] = [];
      await expect(codeImport.convert(REQUEST, (operation) => seen.push(operation), AbortSignal.abort(reason))).rejects.toBe(reason);
      expect(seen).toEqual([]);
    });
  });
}
