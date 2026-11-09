// The bridge-core target: common/workers/py's bridge_core in a CPython process, for the encoder
// vectors. It answers FunctionService's SaveTmpFunction and Compute for temporary bricks
// as the server's function service does with its workers: it keeps each brick's code, describes
// it with the bridge's ExtractTmpFnMetadata, and runs it with ComputeTmpFn. bridge_core_host.py
// serves those two over stdin and stdout, in a process started on the first call. No other
// method answers.
// The bridge-core-pyodide target answers the same, from bridge_core in Pyodide.

import { type ChildProcess, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { type Reply, type Target, TargetFailure } from '../target.ts';

const HOST = fileURLToPath(new URL('./bridge_core_host.py', import.meta.url));
const INVALID_ARGUMENT = 3;
const NOT_FOUND = 5;
const UNIMPLEMENTED = 12;

interface BridgeCoreTargetOptions {
  /** A CPython 3.14 or later with bridge_core's dependencies. Default: $CONFORMANCE_PYTHON, else python3. */
  python?: string;
}

/** bridge_core_host.py's answer to a request. */
export type HostReply = { response: unknown } | { error: { code: number; message: string } };

/** Where bridge_core_host.py answers the target's requests, one at a time, in order. */
export interface BridgeCoreHost {
  ask(method: string, request: unknown): Promise<HostReply>;
  /** Frees the host once it has answered what it was asked. */
  close(): Promise<void>;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);

// protojson readers take a field by its proto name or its lowerCamelCase one
const field = (x: Record<string, unknown>, name: string): unknown =>
  x[name] ?? x[name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())];

const error = (code: number, message: string): Reply => ({ ok: false, error: { code, message, details: [] } });

/** The Python process, which answers one request at a time, in order. */
class Host implements BridgeCoreHost {
  private readonly child: ChildProcess;
  private readonly pending: { resolve: (reply: HostReply) => void; reject: (err: Error) => void }[] = [];
  private readonly closed: Promise<void>;
  private failure?: TargetFailure;
  private stderr = '';

  constructor(python: string) {
    this.child = spawn(python, ['-I', HOST], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.closed = new Promise((resolve) => this.child.on('close', () => resolve()));
    this.child.on('error', (err) => this.fail(`couldn't run ${python}: ${err.message}`));
    this.child.on('close', (code, signal) =>
      this.fail(`bridge-core's Python exited with ${signal ?? code}${this.stderr ? `:\n${this.stderr.trimEnd()}` : ''}`));
    // a write after the process died fails here, and the close above reports why
    this.child.stdin!.on('error', () => {});
    this.child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4000);
    });
    createInterface({ input: this.child.stdout! }).on('line', (line) => {
      const next = this.pending.shift();
      try {
        next?.resolve(JSON.parse(line) as HostReply);
      } catch {
        next?.reject(new TargetFailure(`bridge-core answered ${line.slice(0, 200)}`));
      }
    });
  }

  ask(method: string, request: unknown): Promise<HostReply> {
    if (this.failure) {
      return Promise.reject(this.failure);
    }
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.child.stdin!.write(`${JSON.stringify({ method, request })}\n`);
    });
  }

  /** Ends the process once it has answered what it was asked. */
  async close(): Promise<void> {
    this.child.stdin!.end();
    await this.closed;
  }

  private fail(why: string): void {
    this.failure ??= new TargetFailure(why);
    for (const { reject } of this.pending.splice(0)) {
      reject(this.failure);
    }
  }
}

export class BridgeCoreTarget implements Target {
  readonly name: string = 'bridge-core';
  readonly skipsEnterpriseOnly = true;
  // faasd-worker runs bricks on bridge_core, so the two share one list of known failures.
  readonly bridge: string = 'faasd-worker';
  private readonly python: string;
  private readonly codes = new Map<string, string>();
  private host?: BridgeCoreHost;

  constructor(options: BridgeCoreTargetOptions = {}) {
    this.python = options.python ?? (process.env.CONFORMANCE_PYTHON || 'python3');
  }

  async call(method: string, body: unknown): Promise<Reply> {
    const request = isObject(body) ? body : {};
    switch (method) {
      case 'mq.faasd.FunctionService/SaveTmpFunction': {
        const functionCode = field(request, 'function_code');
        const { code, id } = isObject(functionCode)
          ? { code: field(functionCode, 'code'), id: field(functionCode, 'function_id') } : {};
        if (typeof code !== 'string' || typeof id !== 'string') {
          return error(INVALID_ARGUMENT, 'SaveTmpFunction needs function_code with code and function_id');
        }
        const reply = await this.ask('ExtractTmpFnMetadata', { code, functionId: id });
        if (reply.ok) {
          this.codes.set(id, code);
        }
        return reply;
      }
      case 'mq.faasd.FunctionService/Compute': {
        const id = field(request, 'function_id');
        const code = typeof id === 'string' ? this.codes.get(id) : undefined;
        if (code === undefined) {
          return error(NOT_FOUND, `no such function: ${String(id)}`);
        }
        return this.ask('ComputeTmpFn', {
          code, functionName: id, inputs: field(request, 'inputs') ?? {}, withStdouterr: field(request, 'with_stdouterr') ?? false,
        });
      }
      default:
        return error(UNIMPLEMENTED, `${this.name} has no ${method}`);
    }
  }

  async close(): Promise<void> {
    await this.host?.close();
  }

  private async ask(method: string, request: unknown): Promise<Reply> {
    this.host ??= this.startHost();
    const reply = await this.host.ask(method, request);
    return 'error' in reply ? error(reply.error.code, reply.error.message) : { ok: true, response: reply.response };
  }

  /** Starts the host, on the first call that needs it. */
  protected startHost(): BridgeCoreHost {
    return new Host(this.python);
  }
}
