// Sandboxes: a bundle from outside the app, opened in a workspace of its
// own, in memory, that holds the bundle alone, so its dagboards compute as they open, without the
// user trusting it first. Its bricks run in runtime hosts of their own, which close with it, so
// what they leave behind in Python never reaches a brick of the user's own, and in the sandbox's
// workspace they find none of the user's dagboards, bricks or data files. Like every brick, they
// run on the hosts' opaque origin, where the user's workspace can't be reached. Trusting
// the bundle imports it into the user's workspace.
//
// OpenSandbox answers the sandbox's id, and a call whose metadata names it in SANDBOX_METADATA
// goes to the sandbox's router, which serves the workspace's methods on the sandbox's workspace.
// Nothing of a sandbox is kept: CloseSandbox drops it, and so does opening more than the limit,
// the oldest first.

import { CLOSE_SANDBOX, OPEN_SANDBOX, SANDBOX_METADATA, type OpenedSandbox } from '@microquant/contracts/bundles';
import { Code, RpcError, type Handler } from '@microquant/contracts/rpc';
import type { PortMethods } from './bundles/index.ts';

/** A sandbox: the router over its workspace, and how to drop it. */
export interface Sandbox {
  readonly router: Handler;
  /** Drops its workspace, and closes its hosts. */
  close(): void;
}

/** How many sandboxes stay open at once, by default: the one a tab shows, and the one it opens next. */
const SANDBOX_LIMIT = 2;

export class Sandboxes {
  private readonly open: (bundle: Uint8Array) => Promise<Sandbox>;
  private readonly limit: number;
  // By id, oldest first
  private readonly sandboxes = new Map<string, Sandbox>();

  /** `open` opens a bundle in a new sandbox, and rejects as the bundle's import does. */
  constructor(open: (bundle: Uint8Array) => Promise<Sandbox>, limit = SANDBOX_LIMIT) {
    this.open = open;
    this.limit = limit;
  }

  methods(): PortMethods {
    return {
      [OPEN_SANDBOX]: async (body): Promise<OpenedSandbox> => {
        const sandbox = await this.open(bundleOf(body));
        const id = crypto.randomUUID();
        this.sandboxes.set(id, sandbox);
        for (const [oldest, open] of this.sandboxes) {
          if (this.sandboxes.size <= this.limit) {
            break;
          }
          open.close();
          this.sandboxes.delete(oldest);
        }
        return { sandbox: id };
      },
      [CLOSE_SANDBOX]: async (body) => {
        const id = idOf(body);
        this.sandboxes.get(id)?.close();
        this.sandboxes.delete(id);
        return null;
      },
    };
  }

  /**
   * The sandbox a call's metadata names, or undefined for a call to the user's workspace. A
   * sandbox that isn't open, or no longer is, is NOT_FOUND.
   */
  of(metadata: Record<string, string>): Sandbox | undefined {
    const id = metadata[SANDBOX_METADATA];
    if (id === undefined) {
      return undefined;
    }
    const sandbox = this.sandboxes.get(id);
    if (sandbox === undefined) {
      throw new RpcError(Code.NOT_FOUND, 'The sandbox is closed: open the bundle again');
    }
    return sandbox;
  }

  /** Closes every sandbox. */
  close(): void {
    this.sandboxes.forEach((sandbox) => sandbox.close());
    this.sandboxes.clear();
  }
}

function fieldsOf(body: unknown, what: string): Record<string, unknown> {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid(`${what} must be an object`);
  }
  return body as Record<string, unknown>;
}

// The bundle's bytes: a Uint8Array, or any view of an ArrayBuffer, or one
function bundleOf(body: unknown): Uint8Array {
  const { bundle } = fieldsOf(body, 'OpenSandboxRequest');
  if (bundle instanceof Uint8Array) {
    return bundle;
  }
  if (ArrayBuffer.isView(bundle)) {
    return new Uint8Array(bundle.buffer, bundle.byteOffset, bundle.byteLength);
  }
  if (bundle instanceof ArrayBuffer) {
    return new Uint8Array(bundle);
  }
  throw invalid('bundle must be bytes, a Uint8Array');
}

function idOf(body: unknown): string {
  const { sandbox } = fieldsOf(body, 'CloseSandboxRequest');
  if (typeof sandbox !== 'string' || sandbox === '') {
    throw invalid('sandbox must be the id OpenSandbox answered');
  }
  return sandbox;
}

const invalid = (message: string) => new RpcError(Code.INVALID_ARGUMENT, message);
