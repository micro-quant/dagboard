// The Pyodide host under Pyodide in Node, in a worker thread (node-host.ts), called over a
// MessageChannel as the monoserver's pool calls it, with the process in America/New_York (npm run
// test:pyodide): Start, bricks in UTC, the four methods on bridge-core's fixture library and on
// temporary bricks, a brick's logging, faasd-worker's errors, an interrupt, a Pyodide that fails,
// the analyser's methods on bridge-core's samples (common/workers/py/tests/analysis): notebooks,
// modules, a project's zip, a workbook and a CSV file, one module split into bricks and a plan and a
// plan joined back into one (onefile), ScanCode on the scan's fixtures
// (common/workers/py/tests/scan), and the data files a brick reads. Hosts of their own keep the
// managed Python environment: its base loaded at start, an allow-listed package loaded on first
// import, imports refused by name unless the code guards them, and a git library's declaration read
// from Start.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { COMMON } from '@microquant/bridge-core-pyodide';
import { Code } from '@microquant/contracts/rpc';
import {
  ANALYZE_CODE, ANALYZE_PROJECT, ANALYZE_SHEET, JOIN_MODULE, PUT_DATA_FILES, READ_CODE, READ_SHEET, SCAN_CODE, SHEET_TABLES, SIGINT, SPLIT_MODULE,
  START_RUNTIME_WORKER, WORKER_COMPUTE, WORKER_EXTRACT_TMP_FN_METADATA, WORKER_VALIDATE_SYNTAX, type CodeSteps, type PackageFile,
  type SheetCells, type SheetTable,
} from '@microquant/contracts/runtime-worker';
import { FunctionMetadataSchema, LogEntry_LogType } from '@microquant/contracts/shared/faasd';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { environment } from '../../build/plan.ts';
import { codeRequest, errorOf, float, outputOf, TestHost } from './calls.ts';

const DOUBLE = 'def handle(x: float) -> float:\n    return 2 * x\n';
const SAMPLES = ['notebooks', 'modules'].flatMap((folder) => {
  const dir = `${COMMON}/workers/py/tests/analysis/${folder}`;
  return readdirSync(dir).filter((name) => /\.(ipynb|py)$/.test(name)).map((name) => ({ name, path: `${dir}/${name}` }));
});
const WORKBOOK = `${COMMON}/workers/py/tests/analysis/workbooks/sales.xlsx`;
const CSV = `${COMMON}/workers/py/tests/analysis/workbooks/regional_sales.csv`;
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const readCode = async (name: string, data: Uint8Array, steps?: string[]): Promise<CodeSteps> =>
  JSON.parse((await host.client.unary(READ_CODE, { name, data, steps })) as string) as CodeSteps;

let host: TestHost;
const interrupt = new Uint8Array(new SharedArrayBuffer(1));

beforeAll(async () => {
  host = await TestHost.start(new URL('./node-host.ts', import.meta.url), { assets: 'file:///unused/', interrupt });
});

afterAll(() => host.close());

describe('the Pyodide host, in a process in America/New_York', () => {
  it("runs in the user's zone outside the worker", () => {
    expect(new Date(2026, 0, 15).getTimezoneOffset()).toBe(300);
    expect(new Date(2026, 6, 15).getTimezoneOffset()).toBe(240);
  });

  it('gives bricks UTC: time, datetime.now() and mktime', async () => {
    const code = `import time
from datetime import datetime, timezone


def handle() -> str:
    t = time.time()
    now, utc = datetime.now(), datetime.now(timezone.utc).replace(tzinfo=None)
    return " ".join(str(x) for x in [
        time.timezone, time.altzone, time.daylight,
        abs((now - utc).total_seconds()) < 60,
        time.localtime(t).tm_hour == time.gmtime(t).tm_hour,
        time.mktime(time.localtime(t)) == int(t),
    ])
`;
    expect(outputOf(await host.temporary(code))).toEqual({ scalar: { string: '0 0 0 True True True' } });
  });

  it('starts once, and serves only the four methods', async () => {
    await expect(errorOf(host.client.unary(START_RUNTIME_WORKER, { assets: 'file:///unused/' }))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await expect(errorOf(host.client.unary('mq.faasd.WorkerService/GetEnvironment', new Uint8Array()))).resolves.toMatchObject({ code: Code.UNIMPLEMENTED });
    await expect(errorOf(host.client.unary(WORKER_COMPUTE, { request: {} }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('imports a library brick by name on its first call, and fails one that is not there with NOT_FOUND', async () => {
    const response = await host.library('geo.flat.area', { w: float(2), h: float(3.5) });
    expect(outputOf(response)).toEqual(float(7));
    // geo.volume imports geo.flat.area itself
    expect(outputOf(await host.library('geo.volume', { w: float(2), h: float(3.5), d: float(2) }))).toEqual(float(14));
    expect(outputOf(await host.library('geo.flat.area', { w: float(1), h: float(1) }))).toEqual(float(1));

    await expect(errorOf(host.library('geo.missing'))).resolves.toMatchObject({ code: Code.NOT_FOUND, message: `"Missing function 'geo.missing'"` });
    // A package, with no handle
    await expect(errorOf(host.library('geo.flat'))).resolves.toMatchObject({ code: Code.NOT_FOUND });
    await expect(errorOf(host.library('nowhere.at.all'))).resolves.toMatchObject({ code: Code.NOT_FOUND });
  });

  it("runs temporary bricks, with a brick's own error in the response and the bridge's failures as INTERNAL", async () => {
    const doubled = await host.temporary(DOUBLE, { x: float(21) });
    expect(outputOf(doubled)).toEqual(float(42));

    const failed = await host.temporary('def handle() -> float:\n    print("trying")\n    raise ValueError("bad input")\n');
    expect(failed.union).toMatchObject({ case: 'error', value: { message: expect.stringContaining('bad input') } });
    expect(failed.logs.map((log) => log.message)).toEqual(['trying']);

    await expect(errorOf(host.temporary('raise RuntimeError("at import")\n\ndef handle() -> float:\n    return 1.0\n'))).resolves
      .toMatchObject({ code: Code.INTERNAL, message: 'at import' });
    await expect(errorOf(host.temporary('def handle() -> float:\n    raise SystemExit(3)\n'))).resolves
      .toMatchObject({ code: Code.INTERNAL, message: 'SystemExit: 3' });
  });

  it('says a result too large for Python\'s memory is, and names a failure that has no text', async () => {
    // Encoding the result runs out of memory once, as for a table of tens of millions of rows,
    // which takes longer and gigabytes to do for real
    const oom = (raised: string) => `import bridge_core.encoder as encoder

def handle() -> float:
    encode = encoder.obj_map_to_value_map

    def failing(*args):
        encoder.obj_map_to_value_map = encode
        raise ${raised}

    encoder.obj_map_to_value_map = failing
    return 1.0
`;
    await expect(errorOf(host.temporary(oom('MemoryError')))).resolves.toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: expect.stringMatching(/^The brick's inputs or result are too large for the memory Python has/),
    });
    await expect(errorOf(host.temporary(oom('LookupError')))).resolves.toMatchObject({ code: Code.INTERNAL, message: 'LookupError' });
    // A MemoryError in the brick's own code is its error, with its line
    const failed = await host.temporary('def handle() -> float:\n    raise MemoryError\n');
    expect(failed.union).toMatchObject({ case: 'error', value: { message: 'MemoryError (line 2 in brick)' } });
    expect(outputOf(await host.temporary(DOUBLE, { x: float(21) }))).toEqual(float(42));
  });

  it("runs a brick that logs through the root logger, with its lines in its own call's logs", async () => {
    const logs = 'import logging\n\ndef handle(x: float) -> float:\n    logging.warning("call %s", x)\n    return x\n';
    const first = await host.temporary(logs, { x: float(1) });
    expect(outputOf(first)).toEqual(float(1));
    expect(first.logs.map((log) => log.message)).toEqual(['WARNING: call 1.0']);
    const second = await host.temporary(logs, { x: float(2) });
    expect(second.logs.map((log) => log.message)).toEqual(['WARNING: call 2.0']);
    await host.temporary('import logging\n\ndef handle() -> float:\n    logging.getLogger().handlers.clear()\n    return 0.0\n');
  });

  it("shows a brick's lines at INFO and above with its run, below WARNING on stdout, and the bridge's own from WARNING up", async () => {
    const code = `import logging

log = logging.getLogger(__name__)
log.info("module info")


def handle(x: float) -> float:
    log.debug("module debug")
    log.info("named info %s", x)
    logging.info("root info")
    logging.debug("root debug")
    logging.getLogger("mine").warning("warn")
    logging.getLogger("mine.child").error("error")
    logging.getLogger("bridge_core.runner").info("bridge info")
    logging.getLogger("bridge_core.runner").warning("bridge warning")
    return x
`;
    const response = await host.temporary(code, { x: float(1) });
    expect(outputOf(response)).toEqual(float(1));
    // the bridge's own lines below WARNING stay out
    expect(response.logs.map((log) => [log.type, log.message])).toEqual([
      [LogEntry_LogType.STDOUT, 'INFO: module info'],
      [LogEntry_LogType.STDOUT, 'INFO: named info 1.0'],
      [LogEntry_LogType.STDOUT, 'INFO: root info'],
      [LogEntry_LogType.STDERR, 'WARNING: warn'],
      [LogEntry_LogType.STDERR, 'ERROR: error'],
      [LogEntry_LogType.STDERR, 'WARNING: bridge warning'],
    ]);
  });

  it('runs a brick at the level it sets with basicConfig, for its call alone', async () => {
    const debug = 'import logging\n\nlogging.basicConfig(level=logging.DEBUG, force=True)\n\n\ndef handle() -> float:\n'
      + '    logging.getLogger("mine").debug("named debug")\n    logging.debug("root debug")\n    return 0.0\n';
    const quiet = 'import logging\n\n\ndef handle() -> float:\n    logging.basicConfig(level=logging.WARNING)\n'
      + '    logging.info("dropped")\n    logging.getLogger().handlers.clear()\n    logging.disable(logging.CRITICAL)\n    return 0.0\n';
    const plain = 'import logging\n\n\ndef handle() -> float:\n    logging.debug("dropped")\n    logging.info("plain info")\n    return 0.0\n';
    expect((await host.temporary(debug)).logs.map((log) => log.message)).toEqual(['DEBUG: named debug', 'DEBUG: root debug']);
    expect((await host.temporary(quiet)).logs).toEqual([]);
    // what the calls before set, a level, no handlers, logging.disable, doesn't reach the next
    expect((await host.temporary(plain)).logs.map((log) => log.message)).toEqual(['INFO: plain info']);
  });

  it("starts a brick's named loggers as a brick that sets nothing finds them, whatever a brick before it set on them", async () => {
    // every temporary brick's module is named tmp, so getLogger(__name__) gives each the same logger
    const quiet = 'import logging\n\nlog = logging.getLogger(__name__)\nlog.setLevel(logging.WARNING)\n'
      + 'logging.getLogger("prices").addHandler(logging.StreamHandler())\n\n\ndef handle() -> float:\n'
      + '    log.info("dropped")\n    logging.getLogger("prices").warning("once")\n    return 0.0\n';
    const plain = 'import logging\n\n\ndef handle() -> float:\n    logging.getLogger(__name__).info("shown")\n'
      + '    logging.getLogger("prices").warning("once")\n    return 0.0\n';
    // what a brick sets applies in its own call, on every run, with its handler's line once
    for (let run = 0; run < 2; run++) {
      expect((await host.temporary(quiet)).logs.map((log) => log.message)).toEqual(['once', 'WARNING: once']);
    }
    expect((await host.temporary(plain)).logs.map((log) => log.message)).toEqual(['INFO: shown', 'WARNING: once']);
  });

  it("reads a temporary brick's metadata, loading the Pyodide packages its code imports", async () => {
    const code = 'import pytest\n\n\ndef handle(x: float, label: str = "a") -> str:\n    \'\'\'pytest\'s version.\'\'\'\n    return pytest.__version__\n';
    const metadata = await host.call(WORKER_EXTRACT_TMP_FN_METADATA, codeRequest(code), FunctionMetadataSchema);
    expect(metadata.inputs.map((input) => input.name)).toEqual(['x', 'label']);
    expect(metadata.doc).toBe("pytest's version.");
    expect(outputOf(await host.temporary(code, { x: float(1) }))).toEqual({ scalar: { string: '9.0.2' } });
  });

  it("leaves User-Agent out of a brick's requests on urllib3's fetch routes, as on its XHR one", async () => {
    // urllib3, which node-host.ts loads, imported at run time
    const code = `import importlib


def handle() -> str:
    fetch = importlib.import_module("urllib3.contrib.emscripten.fetch")
    request = importlib.import_module("urllib3.contrib.emscripten.request").EmscriptenRequest(method="GET", url="https://data.example/a.csv")
    # As requests sets them
    for name in ["User-Agent", "Accept-Encoding", "Accept", "Connection"]:
        request.set_header(name, "a value")
    # What the fetch routes send, which compare names as urllib3 stores them
    return " ".join(name for name in request.headers if name not in fetch.HEADERS_TO_IGNORE)
`;
    expect(outputOf(await host.temporary(code))).toEqual({ scalar: { string: 'Accept-encoding Accept Connection' } });
  });

  it("fails a brick's request whose XHR ends with status 0, as Firefox's does where it can't load the URL, and passes on real answers", async () => {
    // urllib3's XHR route on a stand-in for the browser's XMLHttpRequest. Firefox's synchronous XHR
    // in a worker ends with status 0 for a host it can't reach, or one whose CORS policy refuses
    // the page, where Chromium's and WebKit's throw a NetworkError
    const code = `import importlib
import types


class Xhr:
    def __init__(self, status):
        self.status = status
        self.response = types.SimpleNamespace(to_py=lambda: memoryview(b"a,b"))

    def open(self, *args):
        pass

    def setRequestHeader(self, *args):
        pass

    def send(self, body):
        pass

    def getAllResponseHeaders(self):
        return ""


def handle() -> str:
    fetch = importlib.import_module("urllib3.contrib.emscripten.fetch")
    request = importlib.import_module("urllib3.contrib.emscripten.request").EmscriptenRequest(method="GET", url="https://data.example/a.csv")
    browser = fetch.js
    answers = []
    try:
        for status in (0, 200, 404):
            fetch.js = types.SimpleNamespace(XMLHttpRequest=types.SimpleNamespace(new=lambda: Xhr(status)))
            try:
                answers.append(str(fetch.send_request(request).status_code))
            except fetch._RequestError as err:
                answers.append(f"{type(err).__name__}: {err.message}")
    finally:
        fetch.js = browser
    return " | ".join(answers)
`;
    expect(outputOf(await host.temporary(code))).toEqual({
      scalar: {
        string: "_RequestError: A network error occurred: the browser couldn't load https://data.example/a.csv; its host may be " +
          'unreachable, or not let other sites read its answers (CORS) | 200 | 404',
      },
    });
  });

  it("sends a brick's request that carries a secret's placeholder through the frame, and refuses it without a way there", async () => {
    // urllib3's routes with a stand-in for the worker's mqEgress, which egress.ts gives a host that
    // runs the user's own bricks: the request goes to it whole, and its answer comes back
    const code = `import importlib
import types

PLACEHOLDER = "mqsec_" + "a" * 32


def handle() -> str:
    fetch = importlib.import_module("urllib3.contrib.emscripten.fetch")
    EmscriptenRequest = importlib.import_module("urllib3.contrib.emscripten.request").EmscriptenRequest
    request = EmscriptenRequest(method="GET", url="https://api.example/q?key=" + PLACEHOLDER)
    request.set_header("Authorization", "apikey " + PLACEHOLDER)
    browser = fetch.js
    sent = []

    def egress(payload):
        asked = payload.to_py()
        sent.append(asked["url"] + " " + " ".join(value for name, value in asked["headers"] if name == "Authorization"))
        return fetch.to_js({"status": 200, "headers": [["content-type", "text/csv"]], "body": fetch.to_js(b"a,b")}, dict_converter=browser.Object.fromEntries)

    answers = []
    try:
        fetch.js = types.SimpleNamespace(mqEgress=egress, Object=browser.Object)
        response = fetch.send_request(request)
        answers.append(f"{response.status_code} {response.body!r} {response.headers['content-type']}")
        answers.append(str(fetch.send_streaming_request(request)))
        fetch.js = types.SimpleNamespace(Object=browser.Object)
        try:
            fetch.send_request(request)
        except fetch._RequestError as err:
            answers.append(err.message)
    finally:
        fetch.js = browser
    return " | ".join(sent + answers)
`;
    const placeholder = `mqsec_${'a'.repeat(32)}`;
    expect(outputOf(await host.temporary(code))).toEqual({
      scalar: {
        string: `https://api.example/q?key=${placeholder} apikey ${placeholder} | 200 b'a,b' text/csv | None | ` +
          "this request carries a secret's placeholder, which only the app's own Logic Bricks can send, on a page that is cross-origin isolated",
      },
    });
  });

  it('checks syntax as faasd-worker does', async () => {
    await expect(host.client.unary(WORKER_VALIDATE_SYNTAX, codeRequest(DOUBLE))).resolves.toEqual(new Uint8Array());
    const error = await errorOf(host.client.unary(WORKER_VALIDATE_SYNTAX, codeRequest('def handle(:\n    return 1\n')));
    expect(error).toMatchObject({ code: Code.INTERNAL, message: expect.stringMatching(/^SyntaxError at line 1, column \d+: /) });
  });

  it("analyses bridge-core's samples as it does in CPython, and reads their steps, loading none of their packages", async () => {
    expect(SAMPLES).toHaveLength(6);
    for (const { name, path } of SAMPLES) {
      const data = new Uint8Array(readFileSync(path));
      const analysis = await host.client.unary(ANALYZE_CODE, { name, data });
      expect(JSON.parse(analysis as string)).toEqual(JSON.parse(readFileSync(path.replace(/\.\w+$/, '.analysis.json'), 'utf8')));
      const steps = (JSON.parse(analysis as string) as CodeSteps).steps.map(({ id, kind, lines }) => ({ id, kind, lines }));
      const code = await readCode(name, data);
      expect(code.steps.map(({ id, kind, lines }) => ({ id, kind, lines }))).toEqual(steps);
      expect(code.omitted).toEqual([]);
      const last = code.steps.at(-1)!;
      expect(await readCode(name, data, [last.id])).toEqual({ file: name, steps: [last], omitted: [] });
    }
    // The samples import these, which no call loaded
    const found = 'import importlib.util\n\n\ndef handle() -> str:\n    return str([importlib.util.find_spec(n) for n in ("matplotlib", "plotly", "seaborn")])\n';
    expect(outputOf(await host.temporary(found))).toEqual({ scalar: { string: '[None, None, None]' } });
  });

  it("gives bridge-core's sample project's overview as CPython does, and reads its files, leaving out what it leaves out", async () => {
    const projects = `${COMMON}/workers/py/tests/analysis/projects`;
    const data = new Uint8Array(readFileSync(`${projects}/sales_project.zip`));
    const overview = await host.client.unary(ANALYZE_PROJECT, { name: 'sales_project.zip', data });
    expect(JSON.parse(overview as string)).toEqual(JSON.parse(readFileSync(`${projects}/sales_project.analysis.json`, 'utf8')));

    const member = 'sales_project/run_report.py';
    const alone = new Uint8Array(readFileSync(`${projects}/${member}`));
    const analysis = JSON.parse((await host.client.unary(ANALYZE_CODE, { name: 'sales_project.zip', data, member })) as string);
    expect(analysis).toEqual(JSON.parse((await host.client.unary(ANALYZE_CODE, { name: `sales_project.zip/${member}`, data: alone })) as string));
    expect(analysis.source.name).toBe(`sales_project.zip/${member}`);
    const code = JSON.parse((await host.client.unary(READ_CODE, { name: 'sales_project.zip', data, steps: ['main'], member })) as string) as CodeSteps;
    expect(code).toMatchObject({ file: `sales_project.zip/${member}`, steps: [{ id: 'main', source: expect.stringContaining('main()') }] });

    await expect(errorOf(host.client.unary(READ_CODE, { name: 'sales_project.zip', data, member: 'sales_project/.env' }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'sales_project.zip/sales_project/.env is left out of the project, as a hidden file or folder, so it isn\'t read',
    });
    await expect(errorOf(host.client.unary(ANALYZE_PROJECT, { name: 'notes.zip', data: encode('not a zip') }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "notes.zip isn't a zip that can be read",
    });
  });

  it('reads what the analyser refuses, which AnalyzeCode fails with INVALID_ARGUMENT', async () => {
    const old = encode(JSON.stringify({ nbformat: 3, nbformat_minor: 0, metadata: {}, worksheets: [{ cells: [{ cell_type: 'code', input: 'x = 1', outputs: [] }] }] }));
    await expect(errorOf(host.client.unary(ANALYZE_CODE, { name: 'old.ipynb', data: old }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: expect.stringMatching(/^old\.ipynb is in nbformat 3, and only nbformat 4 notebooks can be read/),
    });
    expect((await readCode('old.ipynb', old)).steps).toEqual([{ id: 'cell-1', kind: 'code', lines: { start: 1, end: 1 }, source: 'x = 1', truncated: false }]);

    const csv = encode('date,close\n2024-01-02,101.5\n');
    await expect(errorOf(host.client.unary(ANALYZE_CODE, { name: 'prices.csv', data: csv }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect((await readCode('prices.csv', csv)).steps).toMatchObject([{ id: 'file', kind: 'raw', lines: { start: 1, end: 2 } }]);
    await expect(errorOf(readCode('prices.csv', csv, ['cell-1']))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'prices.csv has no step cell-1',
    });
    // JSON's lone surrogates, which Python keeps and can't parse, reach JavaScript as they are
    const odd = encode('{"nbformat": 4, "nbformat_minor": 5, "metadata": {}, "cells": [{"cell_type": "code", "id": "a", "metadata": {}, "outputs": [], "execution_count": null, "source": "s = \'\\ud800\'"}]}');
    expect((await readCode('odd.ipynb', odd)).steps[0]?.source).toBe("s = '\ud800'");
    expect(JSON.parse((await host.client.unary(ANALYZE_CODE, { name: 'odd.ipynb', data: odd })) as string)).toMatchObject({
      steps: [{ id: 'a', parsed: false }], issues: [{ code: 'parse-error', step: 'a', line: 1, column: 6 }],
    });
  });

  it("analyses bridge-core's workbook as it does in CPython, reads its cells and writes its tables' data files", async () => {
    const data = new Uint8Array(readFileSync(WORKBOOK));
    const name = 'sales.xlsx';
    const analysis = JSON.parse((await host.client.unary(ANALYZE_SHEET, { name, data })) as string) as { tables: { dataFile: string }[] };
    expect(analysis).toEqual(JSON.parse(readFileSync(WORKBOOK.replace(/\.xlsx$/, '.analysis.json'), 'utf8')));
    const cells = JSON.parse((await host.client.unary(READ_SHEET, { name, data, ranges: ['Orders!E5', 'Rate'] })) as string) as SheetCells;
    expect(cells).toEqual({
      file: name, withheld: 0, truncated: false, cells: [
        { cell: 'Orders!E5', type: 'number', value: 12.5, formula: '=C5*D5' },
        { cell: 'Inputs!B3', type: 'number', value: 0.25, formula: null },
      ],
    });
    const everything = JSON.parse((await host.client.unary(READ_SHEET, { name, data })) as string) as SheetCells;
    expect(everything.withheld).toBe(60);
    const tables = JSON.parse((await host.client.unary(SHEET_TABLES, { name, data })) as string) as SheetTable[];
    expect(tables.map(({ path }) => path)).toEqual(analysis.tables.map(({ dataFile }) => dataFile));
    expect(tables[0]?.text.split('\n').slice(0, 2)).toEqual(['Date,Region,Units,Price', '2024-01-03,South,2,2.5']);
    await expect(errorOf(host.client.unary(ANALYZE_SHEET, { name: 'old.xlsx', data: encode('not a zip') }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "old.xlsx isn't an Excel workbook (.xlsx): it isn't a zip package",
    });
    await expect(errorOf(host.client.unary(READ_SHEET, { name, data, ranges: ['Nowhere!A1'] }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'sales.xlsx has no range Nowhere!A1; its sheets are Orders, Inputs, Summary',
    });
  });

  it("analyses bridge-core's CSV file as it does in CPython, as a workbook with one table, and writes the table's data file", async () => {
    const data = new Uint8Array(readFileSync(CSV));
    const name = 'regional_sales.csv';
    const analysis = JSON.parse((await host.client.unary(ANALYZE_SHEET, { name, data })) as string);
    expect(analysis).toEqual(JSON.parse(readFileSync(CSV.replace(/\.csv$/, '.analysis.json'), 'utf8')));
    const everything = JSON.parse((await host.client.unary(READ_SHEET, { name, data })) as string) as SheetCells;
    expect(everything.withheld).toBe(4 * (26 - 10));
    const tables = JSON.parse((await host.client.unary(SHEET_TABLES, { name, data })) as string) as SheetTable[];
    expect(tables).toEqual([{ path: 'regional_sales/regional_sales.csv', text: readFileSync(CSV, 'utf8') }]);
    await expect(errorOf(host.client.unary(ANALYZE_SHEET, { name: 'latin.csv', data: new Uint8Array([0x52, 0xe9, 0x67, 0x0a]) }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "latin.csv isn't UTF-8 text, or UTF-16 text with a byte order mark, which are what a CSV file can be read in: save it as CSV UTF-8",
    });
  });

  it("splits bridge-core's one-module samples as CPython does, refusing the one it refuses, and joins the sales plan into its module", async () => {
    const onefile = `${COMMON}/workers/py/tests/analysis/onefile`;
    const samples = readdirSync(onefile).filter((name) => name.endsWith('.py') && !name.endsWith('.joined.py'));
    expect(samples).toEqual(['gauge.py', 'refused.py', 'sales.py']);
    for (const name of samples) {
      const data = new Uint8Array(readFileSync(`${onefile}/${name}`));
      const expected = `${onefile}/${name.replace(/\.py$/, '.split.json')}`;
      if (existsSync(expected)) {
        expect(JSON.parse((await host.client.unary(SPLIT_MODULE, { name, data })) as string), name).toEqual(JSON.parse(readFileSync(expected, 'utf8')));
      } else {
        await expect(errorOf(host.client.unary(SPLIT_MODULE, { name, data })), name).resolves.toMatchObject({
          code: Code.INVALID_ARGUMENT, message: readFileSync(`${onefile}/${name.replace(/\.py$/, '.error.txt')}`, 'utf8').trimEnd(),
        });
      }
    }
    const plan = new Uint8Array(readFileSync(`${onefile}/sales.join.json`));
    const { module } = JSON.parse((await host.client.unary(JOIN_MODULE, { name: 'sales.join.json', data: plan })) as string) as { module: string };
    expect(module).toBe(readFileSync(`${onefile}/sales.joined.py`, 'utf8'));
    // The joined module splits into the same bricks, in the order it writes them
    const resplit = JSON.parse((await host.client.unary(SPLIT_MODULE, { name: 'sales.joined.py', data: encode(module) })) as string) as { bricks: { name: string; code: string }[] };
    const split = JSON.parse(readFileSync(`${onefile}/sales.split.json`, 'utf8')) as { bricks: { name: string; code: string }[] };
    const byName = ({ bricks }: { bricks: { name: string; code: string }[] }) => Object.fromEntries(bricks.map(({ name, code }) => [name, code]));
    expect(byName(resplit)).toEqual(byName(split));
  });

  it("gives bridge-core's sample of workbooks' overview as CPython does, and reads its workbook from the zip as one alone", async () => {
    const projects = `${COMMON}/workers/py/tests/analysis/projects`;
    const data = new Uint8Array(readFileSync(`${projects}/sales_book.zip`));
    const overview = JSON.parse((await host.client.unary(ANALYZE_PROJECT, { name: 'sales_book.zip', data })) as string);
    expect(overview).toEqual(JSON.parse(readFileSync(`${projects}/sales_book.analysis.json`, 'utf8')));
    expect(overview.files.map(({ path, kind }: { path: string; kind: string }) => [path, kind])).toEqual([
      ['sales_book/README.md', 'text'], ['sales_book/data/regions.xlsx', 'data'], ['sales_book/sales.xlsx', 'workbook'],
    ]);

    const member = 'sales_book/sales.xlsx';
    const name = `sales_book.zip/${member}`;
    const alone = new Uint8Array(readFileSync(WORKBOOK));
    const analysis = JSON.parse((await host.client.unary(ANALYZE_SHEET, { name: 'sales_book.zip', data, member })) as string);
    expect(analysis).toEqual({ ...JSON.parse((await host.client.unary(ANALYZE_SHEET, { name: 'sales.xlsx', data: alone })) as string), source: { ...analysis.source } });
    expect(analysis.source.name).toBe(name);
    const cells = JSON.parse((await host.client.unary(READ_SHEET, { name: 'sales_book.zip', data, ranges: ['Rate'], member })) as string) as SheetCells;
    expect(cells).toMatchObject({ file: name, cells: [{ cell: 'Inputs!B3', value: 0.25 }] });
    const tables = JSON.parse((await host.client.unary(SHEET_TABLES, { name: 'sales_book.zip', data, member })) as string) as SheetTable[];
    expect(tables).toEqual(JSON.parse((await host.client.unary(SHEET_TABLES, { name: 'sales.xlsx', data: alone })) as string));
    await expect(errorOf(host.client.unary(ANALYZE_SHEET, { name: 'sales_book.zip', data, member: 'sales_book/README.md' }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "sales_book.zip/sales_book/README.md isn't an Excel workbook (.xlsx or .xlsm), which is what can be read as a spreadsheet",
    });
  });

  it("scans the scan's fixtures as CPython does, with imports checked against Pyodide's lock and the modules added, loading none of their packages", async () => {
    const fixtures = `${COMMON}/workers/py/tests/scan`;
    const file = (name: string) => ({ path: `prices/${name}`, text: readFileSync(`${fixtures}/${name}`, 'utf8') });
    const scan = async (files: { path: string; text: string }[], modules?: string[]) =>
      JSON.parse((await host.client.unary(SCAN_CODE, { files, modules })) as string) as {
        schemaVersion: number;
        files: { file: string; hosts: string[]; findings: { line: number | null; rule: string; name: string | null }[] }[];
        hosts: string[];
      };
    const found = (result: Awaited<ReturnType<typeof scan>>, path: string) =>
      result.files.find(({ file }) => file === path)!.findings.map(({ line, rule, name }) => [line, rule, name]);

    const result = await scan([file('network.py'), file('unlisted.py'), file('clean_prices.py'), { path: 'prices/helpers.py', text: 'def clean(x):\n    return x\n' }]);
    expect(result.schemaVersion).toBe(1);
    expect(result.files.map(({ file }) => file)).toEqual(['prices/clean_prices.py', 'prices/helpers.py', 'prices/network.py', 'prices/unlisted.py']);
    expect(found(result, 'prices/clean_prices.py')).toEqual([]);
    // As test_scan.py's test_network finds them, with requests in Pyodide's lock
    expect(found(result, 'prices/network.py')).toEqual([
      [2, 'network', 'http.client'], [3, 'network', 'socket'], [4, 'network', 'urllib.request'], [6, 'browser', 'js'], [8, 'network', 'requests'],
      [9, 'network', 'pyodide.http'], [15, 'network', 'requests.get'], [16, 'network', 'requests.post'], [17, 'network', 'requests.get'],
      [19, 'network', 'session.get'], [20, 'network', 'urllib.request.urlopen'], [21, 'network', 'http.client.HTTPSConnection'],
      [22, 'network', 'socket.create_connection'], [23, 'network', 'pyodide.http.pyfetch'], [24, 'network', 'js.fetch'], [25, 'network', 'pandas.read_csv'],
    ]);
    expect(result.hosts).toContain('api.example.com');
    // scikit-learn is in Pyodide's lock, and yfinance, geo and torch in neither it nor the files
    const unlisted = (path: string, scanned: Awaited<ReturnType<typeof scan>>) =>
      found(scanned, path).filter(([, rule]) => rule === 'unlisted-import').map(([, , name]) => name);
    expect(unlisted('prices/unlisted.py', result)).toEqual(['yfinance', 'geo', 'torch']);
    // An update's changed file, with the rest of the source's modules
    expect(unlisted('prices/unlisted.py', await scan([file('unlisted.py')], ['geo']))).toEqual(['yfinance', 'torch']);
    // An unreadable file is a finding, not a failure
    expect(found(await scan([{ path: 'broken.py', text: 'def handle(:\n' }]), 'broken.py')).toEqual([[1, 'unreadable', null]]);
    // Nothing they import was loaded
    const loaded = 'import importlib.util\n\n\ndef handle() -> str:\n    return str([importlib.util.find_spec(n) for n in ("sklearn", "requests")])\n';
    expect(outputOf(await host.temporary(loaded))).toEqual({ scalar: { string: '[None, None]' } });
  });

  it('writes data files where a brick reads them, at data/<path> from its working directory, replacing any there, and removes them', async () => {
    const put = (files: { path: string; text: string }[], remove?: string[]) =>
      host.client.unary(PUT_DATA_FILES, { files: files.map(({ path, text }) => ({ path, data: encode(text) })), remove });
    const total = 'import csv\n\n\ndef handle() -> str:\n    with open("data/sales/Orders.csv") as f:\n        return str(sum(int(row["units"]) for row in csv.DictReader(f)))\n';
    await expect(put([{ path: 'sales/Orders.csv', text: 'region,units\nNorth,3\nSouth,4\n' }, { path: 'notes.txt', text: '' }])).resolves.toEqual({});
    expect(outputOf(await host.temporary(total))).toEqual({ scalar: { string: '7' } });
    await put([{ path: 'sales/Orders.csv', text: 'region,units\nNorth,5\n' }]);
    expect(outputOf(await host.temporary(total))).toEqual({ scalar: { string: '5' } });

    // A path outside data/ writes nothing
    for (const path of ['../escape.csv', '/abs.csv', 'a//b.csv', 'a/./b.csv', '']) {
      await expect(errorOf(put([{ path: 'first.csv', text: 'x' }, { path, text: 'x' }]))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    const exists = 'import os\n\n\ndef handle() -> str:\n    return str([os.path.exists(p) for p in ("data/first.csv", "escape.csv", "data/notes.txt")])\n';
    expect(outputOf(await host.temporary(exists))).toEqual({ scalar: { string: '[False, False, True]' } });
    await expect(errorOf(put([{ path: 'notes.txt/inside.csv', text: 'x' }]))).resolves.toMatchObject({
      code: Code.INTERNAL, message: expect.stringMatching(/^could not write a data file: /),
    });
    await expect(errorOf(put([], ['notes.txt', '../escape.csv']))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });

    // Removed with the folders they leave empty, and a file that isn't there is no failure
    await put([{ path: 'deep/er/x.csv', text: 'x' }, { path: 'sales/Returns.csv', text: 'x' }]);
    await expect(put([], ['sales/Orders.csv', 'notes.txt', 'deep/er/x.csv', 'never/there.csv'])).resolves.toEqual({});
    const listed = 'import os\n\n\ndef handle() -> str:\n    return str(sorted(os.listdir("data")))\n';
    expect(outputOf(await host.temporary(listed))).toEqual({ scalar: { string: "['sales']" } });
  });

  it('stops a brick the monoserver interrupts with SIGINT, every time, and runs the next one', async () => {
    for (let round = 0; round < 10; round++) {
      const looping = host.temporary('def handle() -> float:\n    while True:\n        pass\n');
      await new Promise((resolve) => setTimeout(resolve, 300));
      // As the pool does: Pyodide reads the buffer and then sets it to 0, so a SIGINT written
      // between the two is lost, and SIGINT is written again until the brick stops
      const send = () => Atomics.store(interrupt, 0, SIGINT);
      send();
      const again = setInterval(send, 100);
      try {
        await expect(errorOf(looping)).resolves.toMatchObject({ code: Code.INTERNAL, message: 'KeyboardInterrupt' });
      } finally {
        clearInterval(again);
      }
      // And cleared once it has
      Atomics.store(interrupt, 0, 0);
    }
    expect(outputOf(await host.temporary(DOUBLE, { x: float(2) }))).toEqual(float(4));
  });

  it('runs bricks again after SIGINT stopped them while they imported a package, which then imports afresh', async () => {
    // A package that reads a name its submodule's first import binds, as scipy.ndimage does, and
    // whose other submodule's first two imports run until SIGINT stops them, as a slow import does
    const loop = 'import os\n\nif not os.path.exists("/tmp/twice"):\n    open("/tmp/twice" if os.path.exists("/tmp/once") else "/tmp/once", "w").close()\n' +
      '    while True:\n        pass\n';
    const names = 'import slow\n\n\ndef handle() -> str:\n    return " ".join(slow.NAMES)\n';
    const packages: PackageFile[] = [
      { path: 'slow/__init__.py', data: encode('from ._api import *\n\nNAMES = list(_api.__all__)\n\nfrom . import _loop\n') },
      { path: 'slow/_api.py', data: encode('__all__ = ["twice"]\n\n\ndef twice(x):\n    return 2 * x\n') },
      { path: 'slow/_loop.py', data: encode(loop) },
      { path: 'slow/brick.py', data: encode(names) },
    ];
    const buffer = new Uint8Array(new SharedArrayBuffer(1));
    const slow = await TestHost.start(new URL('./node-host.ts', import.meta.url), { assets: 'file:///unused/', interrupt: buffer, packages });
    const interrupted = async (call: Promise<unknown>): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const send = () => Atomics.store(buffer, 0, SIGINT);
      send();
      const again = setInterval(send, 100);
      try {
        await expect(errorOf(call)).resolves.toMatchObject({ code: Code.INTERNAL, message: 'KeyboardInterrupt' });
      } finally {
        clearInterval(again);
      }
      Atomics.store(buffer, 0, 0);
    };
    try {
      // A temporary brick's import, then a library brick's
      await interrupted(slow.temporary(names));
      await interrupted(slow.library('slow.brick'));
      expect(outputOf(await slow.temporary(names))).toEqual({ scalar: { string: 'twice' } });
      expect(outputOf(await slow.library('slow.brick'))).toEqual({ scalar: { string: 'twice' } });
    } finally {
      await slow.close();
    }
  });

  it('fails the call Pyodide fails in UNAVAILABLE, and every later one, as after a trap in WebKit', async () => {
    // Its own host, which the call breaks
    const broken = await TestHost.start(new URL('./node-host.ts', import.meta.url), { assets: 'file:///unused/' });
    try {
      // A call through a null function pointer fails Pyodide itself, which no Python code catches
      const trap = 'import ctypes\n\n\ndef handle() -> float:\n    try:\n        ctypes.CFUNCTYPE(None)(0)()\n    except BaseException:\n        pass\n    return 1.0\n';
      await expect(errorOf(broken.temporary(trap))).resolves.toMatchObject({ code: Code.UNAVAILABLE, message: expect.stringMatching(/^Pyodide failed: ./) });
      await expect(errorOf(broken.temporary(DOUBLE, { x: float(2) }))).resolves.toMatchObject({
        code: Code.UNAVAILABLE, message: 'Pyodide failed in this worker before',
      });
    } finally {
      await broken.close();
    }
  });
});

describe("the managed Python environment, on Pyodide's whole lock", () => {
  const NODE_HOST = new URL('./node-host.ts', import.meta.url);
  const MANAGED = { environment: JSON.stringify(environment()) };
  // A git library's files at a commit, as Start brings them, with its pyproject.toml
  const library = (declared: string): PackageFile[] => [
    { path: 'pyproject.toml', data: encode(`[project]\nname = "rates"\n\n[tool.bricks]\nname = "rates"\npackages = ${declared}\n`) },
    { path: 'rates/__init__.py', data: encode('') },
    { path: 'rates/curve.py', data: encode('import scipy.interpolate\n\n\ndef handle() -> str:\n    return scipy.interpolate.__name__\n') },
    { path: 'rates/model.py', data: encode('import statsmodels.api\n\n\ndef handle() -> str:\n    return "fitted"\n') },
  ];
  const loaded = 'import sys\n\n\ndef handle() -> str:\n    return " ".join(m for m in ["numpy", "pandas", "google.protobuf", "scipy", "matplotlib"] if m in sys.modules)\n';
  let managed: TestHost;

  beforeAll(async () => {
    managed = await TestHost.start(NODE_HOST, { assets: 'file:///unused/' }, MANAGED);
  });

  afterAll(() => managed?.close());

  it('starts with the base loaded, and loads an allow-listed package the first time a brick imports it', async () => {
    expect(outputOf(await managed.temporary(loaded))).toEqual({ scalar: { string: 'numpy pandas google.protobuf' } });
    const fit = 'import scipy.stats\n\n\ndef handle() -> float:\n    return float(scipy.stats.norm.cdf(0))\n';
    expect(outputOf(await managed.temporary(fit))).toEqual(float(0.5));
    expect(outputOf(await managed.temporary(loaded))).toEqual({ scalar: { string: 'numpy pandas google.protobuf scipy' } });
  });

  it('loads a package whole while SIGINT stops the brick that imports it, so that the next brick imports it', async () => {
    const buffer = new Uint8Array(new SharedArrayBuffer(1));
    const loading = await TestHost.start(NODE_HOST, { assets: 'file:///unused/', interrupt: buffer }, MANAGED);
    try {
      const code = 'def handle() -> str:\n    import scipy.stats\n    return scipy.stats.__name__\n';
      const first = loading.temporary(code);
      // While scipy loads, as when a brick is cancelled while its packages download or unpack
      await new Promise((resolve) => setTimeout(resolve, 30));
      const send = () => Atomics.store(buffer, 0, SIGINT);
      send();
      const again = setInterval(send, 10);
      try {
        await errorOf(first);
      } finally {
        clearInterval(again);
      }
      Atomics.store(buffer, 0, 0);
      expect(outputOf(await loading.temporary(code))).toEqual({ scalar: { string: 'scipy.stats' } });
    } finally {
      await loading.close();
    }
  });

  it("loads the optional packages that pandas' features import when they run, and none for plain pandas", async () => {
    const pandas = await TestHost.start(NODE_HOST, { assets: 'file:///unused/' }, MANAGED);
    try {
      const modules = 'import sys\n\n\ndef handle() -> str:\n    return " ".join(m for m in ["pyarrow", "python_calamine", "scipy"] if m in sys.modules)\n';
      const plain = 'import pandas as pd\n\n\ndef handle() -> float:\n    return float(pd.Series([1.0, None, 3.0]).interpolate(method="linear").sum())\n';
      expect(outputOf(await pandas.temporary(plain))).toEqual(float(6));
      expect(outputOf(await pandas.temporary(modules))).toEqual({ scalar: { string: '' } });
      const bricks: [string, number][] = [
        // No such file: pandas reads the engine first, so the call gets this far only once python-calamine loaded
        ['try:\n        pd.read_excel("none.xlsx", engine="calamine")\n    except FileNotFoundError:\n        return 1.0\n    return 0.0', 1],
        ['return float(pd.Series([1.0, None, 3.0, 4.0, 2.0]).interpolate(method="spline", order=2).count())', 5],
        ['return float(pd.DataFrame({"a": [1, 2, 3], "b": [1, 3, 2]}).corr(method="kendall").iloc[0, 1])', 1 / 3],
        ['return float(pd.Series([1.0] * 5).rolling(3, win_type="gaussian").mean(std=1).iloc[-1])', 1],
      ];
      for (const [body, value] of bricks) {
        expect(outputOf(await pandas.temporary(`import pandas as pd\n\n\ndef handle() -> float:\n    ${body}\n`))).toEqual({ scalar: { float: expect.closeTo(value) } });
      }
      expect(outputOf(await pandas.temporary(modules))).toEqual({ scalar: { string: 'python_calamine scipy' } });
    } finally {
      await pandas.close();
    }
  });

  it("refuses a brick's import outside the environment by name, before it runs, and loads none of it", async () => {
    for (const module of ['matplotlib', 'micropip', 'seaborn', 'yfinance']) {
      const code = `import ${module}\n\n\ndef handle() -> float:\n    return 1.0\n`;
      await expect(errorOf(managed.temporary(code))).resolves.toMatchObject({
        code: Code.FAILED_PRECONDITION, message: `No module named '${module}': it isn't in dagboard.ai's environment`,
      });
      await expect(errorOf(managed.call(WORKER_EXTRACT_TMP_FN_METADATA, codeRequest(code), FunctionMetadataSchema))).resolves
        .toMatchObject({ code: Code.FAILED_PRECONDITION });
    }
    expect(outputOf(await managed.temporary(loaded))).toEqual({ scalar: { string: expect.not.stringContaining('matplotlib') } });
  });

  it('runs a brick whose import outside the environment is guarded to its fallback', async () => {
    const guarded = [
      ['try:\n    import orjson as json\nexcept ImportError:\n    import json\n\n\ndef handle() -> str:\n    return json.__name__\n', 'json'],
      [
        'from typing import TYPE_CHECKING\nif TYPE_CHECKING:\n    from matplotlib.axes import Axes\n\n\ndef handle() -> str:\n    return "no axes"\n',
        'no axes',
      ],
      ['try:\n    import ujson\nexcept ImportError:\n    ujson = None\n\n\ndef handle() -> str:\n    return str(ujson)\n', 'None'],
      // A guarded import in the brick's function raises when it runs, for the brick's own except
      [
        'def handle() -> str:\n    try:\n        import yfinance\n    except ModuleNotFoundError as err:\n        return str(err)\n    return "loaded"\n',
        "No module named 'yfinance'",
      ],
    ];
    for (const [code, fallback] of guarded) {
      expect(outputOf(await managed.temporary(code))).toEqual({ scalar: { string: fallback } });
    }
    expect(outputOf(await managed.temporary(loaded))).toEqual({ scalar: { string: expect.not.stringContaining('matplotlib') } });
    // The same import, unguarded, is still refused by name before the brick runs
    await expect(errorOf(managed.temporary('import orjson\n\n\ndef handle() -> str:\n    return "ran"\n'))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "No module named 'orjson': it isn't in dagboard.ai's environment",
    });
  });

  it("gives a git library's bricks the packages its pyproject.toml declares, and refuses the others by name", async () => {
    const git = await TestHost.start(NODE_HOST, { assets: 'file:///unused/', packages: library('["scipy"]') }, MANAGED);
    try {
      const curve = 'from rates import curve\n\n\ndef handle() -> str:\n    return curve.handle()\n';
      expect(outputOf(await git.temporary(curve))).toEqual({ scalar: { string: 'scipy.interpolate' } });
      // Its helper imports statsmodels, which it doesn't declare
      const model = 'from rates import model\n\n\ndef handle() -> str:\n    return model.handle()\n';
      await expect(errorOf(git.temporary(model))).resolves.toMatchObject({
        code: Code.FAILED_PRECONDITION, message: `No module named 'statsmodels' for rates's bricks: add "statsmodels" to [tool.bricks] packages in its pyproject.toml`,
      });
      await expect(errorOf(git.temporary('import networkx\n\n\ndef handle() -> float:\n    return 1.0\n'))).resolves.toMatchObject({
        code: Code.FAILED_PRECONDITION, message: expect.stringContaining("No module named 'networkx' for rates's bricks"),
      });
    } finally {
      await git.close();
    }
  });

  it("runs the bricks of a git library that declares a base package with its optional ones", async () => {
    const git = await TestHost.start(NODE_HOST, { assets: 'file:///unused/', packages: library('["numpy", "pandas", "scipy"]') }, MANAGED);
    try {
      const curve = 'from rates import curve\n\n\ndef handle() -> str:\n    return curve.handle()\n';
      expect(outputOf(await git.temporary(curve))).toEqual({ scalar: { string: 'scipy.interpolate' } });
    } finally {
      await git.close();
    }
  });

  it('refuses a library that declares a package off the allow-list, naming it', async () => {
    await expect(errorOf(TestHost.start(NODE_HOST, { assets: 'file:///unused/', packages: library('["scipy", "matplotlib"]') }, MANAGED))).resolves
      .toMatchObject({
        code: Code.INVALID_ARGUMENT,
        message: "rates's pyproject.toml declares matplotlib in [tool.bricks] packages, which isn't in dagboard.ai's environment",
      });
  });
});
