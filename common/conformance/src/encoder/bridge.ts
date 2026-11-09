// A bridge decodes wire values into what a brick receives and encodes what it returns. The
// encoder vectors run against one through this interface. FunctionServiceBridge reaches a
// bridge through a target's FunctionService, with the checker bricks of the target's language:
// checker.ts's for Python, as the multi-user stack's faasd-worker over HTTP and the single-user
// monoserver's bridge-core run them, and r-checker.ts's for the R bridge.

import { ADMIN, type Target, type User } from '../target.ts';
import { canonical } from '../compare.ts';
import { type Checker, checkerId, type Direction, PYTHON_CHECKER } from './checker.ts';
import { canonicalDataType } from './protojson.ts';

/**
 * A bridge's answer: the value, or why there is none. `refused` is true when the bridge's own
 * decoding or encoding failed, the outcome a vector without a wire value expects, and false
 * when the check failed some other way, such as a checker brick that raised.
 */
type BridgeAnswer = { ok: true; value: unknown } | { ok: false; refused: boolean; message: string };

export interface EncoderBridge {
  /** Names the bridge in the log. */
  readonly name: string;
  /**
   * What a brick declaring `dataType` receives for the wire value `wire`, both in protojson:
   * the description of the native value.
   */
  decode(dataType: unknown, wire: unknown): Promise<BridgeAnswer>;
  /**
   * What a brick declaring `dataType` sends when it returns the native value `native`
   * describes: the wire value, in protojson.
   */
  encode(dataType: unknown, native: unknown): Promise<BridgeAnswer>;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// JSON.stringify writes -0 as 0, and protojson reads a float from a string
function keepNegativeZeros(x: unknown): unknown {
  if (Object.is(x, -0)) {
    return '-0';
  }
  if (Array.isArray(x)) {
    return x.map(keepNegativeZeros);
  }
  return isObject(x) ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, keepNegativeZeros(v)])) : x;
}

interface FunctionServiceBridgeOptions {
  /** The runtime environment the checker bricks run in. Default: test/shared/examples, as mq-init's. */
  runtimeEnvId?: { org: string; bucket: string; name: string };
  /** Who saves and runs them. Default: admin. */
  user?: User;
  /** The checker bricks. Default: the target's, else Python's. */
  checker?: Checker;
}

const SAVE = 'mq.faasd.FunctionService/SaveTmpFunction';
const COMPUTE = 'mq.faasd.FunctionService/Compute';

export class FunctionServiceBridge implements EncoderBridge {
  readonly name: string;
  private readonly target: Target;
  private readonly runtimeEnvId: { org: string; bucket: string; name: string };
  private readonly user: User;
  private readonly checker: Checker;
  // The checker bricks saved so far, by function id
  private readonly saved = new Map<string, Promise<void>>();

  constructor(target: Target, options: FunctionServiceBridgeOptions = {}) {
    this.target = target;
    this.name = target.name;
    this.runtimeEnvId = options.runtimeEnvId ?? { org: 'test', bucket: 'shared', name: 'examples' };
    this.user = options.user ?? ADMIN;
    this.checker = options.checker ?? target.checker ?? PYTHON_CHECKER;
  }

  async decode(dataType: unknown, wire: unknown): Promise<BridgeAnswer> {
    const answer = await this.compute('decode', dataType, keepNegativeZeros(wire));
    if (!answer.ok) {
      return answer;
    }
    const out = answer.value;
    const text = isObject(out) && isObject(out.scalar) ? out.scalar.string : undefined;
    if (typeof text !== 'string') {
      return { ok: false, refused: false, message: `the checker brick returned ${canonical(out)}, not a description` };
    }
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch {
      return { ok: false, refused: false, message: `the checker brick returned ${JSON.stringify(text)}, not JSON` };
    }
  }

  async encode(dataType: unknown, native: unknown): Promise<BridgeAnswer> {
    const answer = await this.compute('encode', dataType, { scalar: { string: JSON.stringify(native) } });
    if (answer.ok && isObject(answer.value) && Object.hasOwn(answer.value, 'error')) {
      return { ok: false, refused: true, message: `encoded as an error value: ${canonical(answer.value.error)}` };
    }
    return answer;
  }

  /** Runs the checker brick for `direction` and `dataType` on `input`. Its value is the output. */
  private async compute(direction: Direction, dataType: unknown, input: unknown): Promise<BridgeAnswer> {
    let id;
    try {
      id = await this.save(direction, dataType);
    } catch (err) {
      return { ok: false, refused: false, message: message(err) };
    }
    const body = { function_id: id, inputs: { items: [{ name: direction === 'decode' ? 'x' : 'd', value: input }] } };
    let reply;
    try {
      reply = await this.target.call(COMPUTE, body, this.user);
    } catch (err) {
      return { ok: false, refused: false, message: `Compute failed: ${message(err)}` };
    }
    // An error status is the worker's: a brick's own exception comes back as the response's error
    if (!reply.ok) {
      return { ok: false, refused: true, message: `error ${reply.error.code}: ${reply.error.message}` };
    }
    const response = reply.response;
    if (isObject(response) && isObject(response.error)) {
      const what = direction === 'decode' ? "the checker brick couldn't describe the value"
        : "the checker brick couldn't build the value";
      return { ok: false, refused: false, message: `${what}: ${String(response.error.message)}` };
    }
    const items = isObject(response) && isObject(response.outputs) && Array.isArray(response.outputs.items)
      ? response.outputs.items : [];
    const output = items.find((item) => isObject(item) && item.name === '');
    if (!isObject(output)) {
      return { ok: false, refused: false, message: `Compute gave no output: ${canonical(response)}` };
    }
    return { ok: true, value: output.value ?? {} };
  }

  /** Saves the checker brick, once per run, and checks the type faasd derived from its annotation or tags. */
  private save(direction: Direction, dataType: unknown): Promise<string> {
    const id = checkerId(direction, dataType, this.checker);
    let saved = this.saved.get(id);
    if (!saved) {
      saved = this.saveChecker(id, direction, dataType);
      this.saved.set(id, saved);
    }
    return saved.then(() => id);
  }

  private async saveChecker(id: string, direction: Direction, dataType: unknown): Promise<void> {
    const body = { function_code: { code: this.checker.source(direction, dataType), function_id: id, runtime_env_id: this.runtimeEnvId } };
    const reply = await this.target.call(SAVE, body, this.user);
    if (!reply.ok) {
      throw new Error(`SaveTmpFunction failed for the ${direction} checker: error ${reply.error.code}: ${reply.error.message}`);
    }
    const meta = reply.response as { inputs?: { spec?: { dataType?: unknown } }[]; outputs?: { dataType?: unknown }[] };
    const declared = direction === 'decode' ? meta.inputs?.[0]?.spec?.dataType : meta.outputs?.[0]?.dataType;
    let got;
    try {
      got = canonical(canonicalDataType(declared));
    } catch (err) {
      throw new Error(`the ${direction} checker's declared type isn't a DataType: ${message(err)}`, { cause: err });
    }
    const want = canonical(canonicalDataType(dataType));
    if (got !== want) {
      throw new Error(`the ${direction} checker declares ${got}, not ${want}`);
    }
  }
}
