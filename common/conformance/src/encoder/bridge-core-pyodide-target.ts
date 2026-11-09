// The bridge-core-pyodide target: the bridge-core target with common/workers/py's bridge_core in
// Pyodide, in this Node process, for the encoder vectors. It loads bridge_core_host.py into
// Pyodide and calls its answer() for each request, so both targets run the same host code.
// @microquant/bridge-core-pyodide boots Pyodide on the first call, from the packages its fetch
// script puts in place; it downloads nothing itself.

import { fileURLToPath } from 'node:url';
import { TargetFailure } from '../target.ts';
import { type BridgeCoreHost, BridgeCoreTarget, type HostReply } from './bridge-core-target.ts';

const HOST = fileURLToPath(new URL('./bridge_core_host.py', import.meta.url));

interface BridgeCorePyodideTargetOptions {
  /** Where Pyodide's packages are. Default: @microquant/bridge-core-pyodide's PACKAGE_DIR. */
  packageDir?: string;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** bridge_core_host.answer in Pyodide, which takes a request's line and gives its reply's. */
async function startPyodide(packageDir?: string): Promise<(line: string) => string> {
  const { loadBridgeCore } = await import('@microquant/bridge-core-pyodide');
  const py = await loadBridgeCore({ packageDir });
  // COMMON is mounted at its own path, so bridge_core_host.py is at HOST in Pyodide too
  return py.runPython(`
import importlib.util, json
spec = importlib.util.spec_from_file_location("bridge_core_host", ${JSON.stringify(HOST)})
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)
lambda line: json.dumps(host.answer(line))
`) as (line: string) => string;
}

class PyodideHost implements BridgeCoreHost {
  private readonly answer: Promise<(line: string) => string>;

  constructor(packageDir?: string) {
    this.answer = startPyodide(packageDir);
    // each ask reports a failed start
    this.answer.catch(() => {});
  }

  async ask(method: string, request: unknown): Promise<HostReply> {
    let answer;
    try {
      answer = await this.answer;
    } catch (err) {
      throw new TargetFailure(`couldn't start bridge-core in Pyodide: ${message(err)}`);
    }
    try {
      return JSON.parse(answer(JSON.stringify({ method, request }))) as HostReply;
    } catch (err) {
      throw new TargetFailure(`bridge-core in Pyodide failed: ${message(err)}`);
    }
  }

  async close(): Promise<void> {}
}

export class BridgeCorePyodideTarget extends BridgeCoreTarget {
  override readonly name = 'bridge-core-pyodide';
  private readonly packageDir?: string;

  constructor(options: BridgeCorePyodideTargetOptions = {}) {
    super();
    this.packageDir = options.packageDir;
  }

  protected override startHost(): BridgeCoreHost {
    return new PyodideHost(this.packageDir);
  }
}
