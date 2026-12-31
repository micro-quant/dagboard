// The single-user assistant's managed AI: a subscriber with no key of their
// own asks microQuant's models through the account service, which charges their credits. The
// monoserver keeps its tool loop and makes one POST /v1/ai/reply per model turn, with the
// subscriber's Firebase ID token, as its engine for the user's own key makes one call to the vendor.
// The service calls the provider itself, Vertex AI as its own service account, and charges the
// subscriber's credits in its own ledger, so the single-user edition calls no multi-user service.
// GET /v1/ai/credits answers the balance, which the assistant's panel shows before a question and
// after each answer.
//
// The browser's side is the monoserver's ManagedEngine and backend-worker; the service, which
// isn't in this repo's open-source part, computes what a call cost from its rate card (credits.ts'
// microcredits()). The window gives the monoserver the token and the service's origin as the
// metadata of the keyed calls (KEYED_METHODS), in place of the user's key, and only while it has no
// key: a call with the user's own key goes to the vendor and is never charged.

/** The route of one model call. */
export const MANAGED_REPLY_PATH = '/v1/ai/reply';
/** The route of the subscriber's credits. */
export const MANAGED_CREDITS_PATH = '/v1/ai/credits';

/** The metadata that carries the subscriber's Firebase ID token, with the keyed methods only. */
export const AI_ACCOUNT_TOKEN_METADATA = 'ai-account-token';
/** The metadata that names the account service's origin, such as https://api.dagboard.ai. */
export const AI_ACCOUNT_SERVICE_METADATA = 'ai-account-service';

/** Part of a message, as the monoserver's engine interface has it. */
export type ManagedPart =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; arguments: unknown }
  | { type: 'tool_result'; callId: string; output: string; isError: boolean };

export interface ManagedMessage {
  role: 'user' | 'assistant';
  parts: ManagedPart[];
  /**
   * The provider's own content of an assistant message that a reply gave, opaque, such as Gemini's
   * thought signatures, which the browser sends back unchanged. The service tags it with the model,
   * and sends it to the provider in place of `parts` only when that model answers.
   */
  providerContent?: string;
}

/** A tool the model may call: an AI operation's name, description and input schema. */
export interface ManagedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** How much the model may think and write before it answers, from least to most. */
export type ManagedEffort = 'low' | 'medium' | 'high';
export const MANAGED_EFFORTS: readonly ManagedEffort[] = ['low', 'medium', 'high'];

/** POST /v1/ai/reply's body. */
export interface ManagedReplyRequest {
  /** The model, by its id on the rate card. Without it, the plan's first answers. */
  model?: string;
  /** The system prompt: the AI instructions. It may be empty. */
  instructions: string;
  tools: ManagedTool[];
  /** The tool the model must call, by name. Without it, the model chooses. */
  toolChoice?: string;
  /** The conversation, oldest first, from a user message. */
  messages: ManagedMessage[];
  /**
   * How much the model may think and write before it answers, which the service passes on in the
   * provider's own setting. Without it, the model's own default. A reader older than this field
   * copies only the fields it knows, so it reads the request without it.
   */
  effort?: ManagedEffort;
}

/** The tokens of one call, by the rate card's kinds (credits.ts' TOKEN_KINDS). */
export interface ManagedUsage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

/**
 * The subscriber's credits, as the account service's ledger keeps them for the period, in
 * millionths of a credit, as JSON numbers.
 */
export interface ManagedCredits {
  /** The plan whose allowance applies, whose models the rate card lists. */
  plan: string;
  /** Whether the allowance has no limit: questions never stop for credits. */
  unlimited: boolean;
  /** The period's allowance: 0 when it's unlimited. */
  allowanceMicrocredits: number;
  /** What the period's calls cost. */
  usedMicrocredits: number;
  /** The top-ups' credits left: the grants' together. */
  topUpMicrocredits: number;
  /**
   * The credit packs' grants that haven't expired, soonest-expiring first, which calls spend after
   * the period's allowance, in this order: none from a service older than that.
   */
  grants?: ManagedGrant[];
  /** What's left: the allowance not used, and the top-ups. 0 when it's unlimited. */
  balanceMicrocredits: number;
  /** Whether a call may start: the allowance is unlimited, or the balance is above 0. */
  available: boolean;
  /** When the period ends, in RFC 3339: when the allowance is set again. */
  periodEnd?: string;
}

/** A credit pack's grant: what's left of its credits, and when that expires, in RFC 3339. */
export interface ManagedGrant {
  /** What's left of it, less what the calls in flight reserved. */
  microcredits: number;
  purchased: string;
  expires: string;
}

/** POST /v1/ai/reply's answer. */
export interface ManagedReply {
  /** The model's message: its text and the tool calls it asks for. */
  message: ManagedMessage & { role: 'assistant' };
  /** The model that answered, by its id on the rate card. */
  model: string;
  usage: ManagedUsage;
  /** What the call cost: 0 on an unlimited plan. */
  chargedMicrocredits: number;
  /** The credits after the charge. */
  credits: ManagedCredits;
}

/**
 * What a suspension of a subscriber's managed AI rests on: a law the use breaks, or a term of
 * microQuant's terms or acceptable use policy (Art. 17(3)(d) and (e) of the Digital Services Act).
 */
export type SuspensionGround = 'LAW' | 'TERMS';
export const SUSPENSION_GROUNDS: readonly SuspensionGround[] = ['LAW', 'TERMS'];

/**
 * Why staff suspended a subscriber's managed AI (Art. 17). What it restricts, the
 * managed AI, until staff lift it, is the suspension's own (Art. 17(3)(a)).
 */
export interface StatementOfReasons {
  /** The facts and circumstances relied on (Art. 17(3)(b)). */
  facts: string;
  /** Whether automated means detected the use, or decided (Art. 17(3)(c)). */
  automated: boolean;
  ground: SuspensionGround;
  /** The law or the term relied on. */
  reference: string;
  /** Why the use breaks it. */
  explanation: string;
  /** How to appeal (Art. 17(3)(f)), in the service's words. */
  redress: string;
}

/** The suspension of the subscriber's managed AI, as they see it. */
export interface ManagedSuspension {
  /** When it started, in RFC 3339, where the service knows. */
  since?: string;
  /** Its statement of reasons: none for one that support set by hand. */
  statement?: StatementOfReasons;
}

/** GET /v1/ai/credits' answer. */
export interface ManagedCreditsReply {
  credits: ManagedCredits;
  /** While the subscriber's managed AI is suspended. */
  suspension?: ManagedSuspension;
}

/**
 * The reasons of the refusals the app acts on, in the body's `reason`, beside its `error`: the
 * service's own words, never the provider's.
 * - CREDITS_EXHAUSTED, with 402 and the `credits`: none are left, checked before the provider is
 *   asked, so the app offers a top-up or the user's own key. Nothing was asked or charged.
 * - MODEL_NOT_IN_PLAN, with 400: the plan doesn't include the model, or includes none.
 * - RATE_LIMITED, with 429 and `retryAfterSeconds`, which Retry-After says too: the subscriber
 *   started as many calls in the last minute as the service lets, so the app waits that
 *   long before it asks again. Nothing was asked or charged.
 * - AI_SUSPENDED, with 403: the subscriber's managed AI is suspended, for abuse of it, until
 *   staff lift it, so the app offers the user's own key, and says where the suspension's statement
 *   of reasons is: GET /v1/ai/credits' `suspension`. Nothing was asked or charged.
 * Other refusals have no reason: 400 for a request the service can't read or that's past its limits
 * (1,000 messages, 256 parts a message, 128 tools), 401 and 403 as for every route, 413 for a body
 * past its size limit (8 MiB by default), 429 when the subscriber has too many calls in flight at
 * once, before anything is reserved, 502 when the provider failed, after the service's own
 * retries, and 503 when the credits can't be read or charged. A model that declines answers
 * 200, with its words, and is charged. Only 503 and a failed connection may be retried: a 502 may
 * follow a charged call.
 */
export const CREDITS_EXHAUSTED = 'CREDITS_EXHAUSTED';
export const MODEL_NOT_IN_PLAN = 'MODEL_NOT_IN_PLAN';
export const RATE_LIMITED = 'RATE_LIMITED';
export const AI_SUSPENDED = 'AI_SUSPENDED';

/** A refusal's body. */
export interface ManagedRefusal {
  error: string;
  reason?: typeof CREDITS_EXHAUSTED | typeof MODEL_NOT_IN_PLAN | typeof RATE_LIMITED | typeof AI_SUSPENDED;
  credits?: ManagedCredits;
  /** With RATE_LIMITED: the whole seconds until a call may start. */
  retryAfterSeconds?: number;
}

/** A body that isn't the shape it should be. */
export class ManagedShapeError extends Error {}

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

function object(value: unknown, where: string): Fields {
  if (!isObject(value)) throw new ManagedShapeError(`${where} isn't an object`);
  return value;
}

function string(fields: Fields, key: string, where: string): string {
  const value = fields[key];
  if (typeof value !== 'string') throw new ManagedShapeError(`${where}.${key} isn't a string`);
  return value;
}

function optionalString(fields: Fields, key: string, where: string): string | undefined {
  return fields[key] === undefined ? undefined : string(fields, key, where);
}

function count(fields: Fields, key: string, where: string): number {
  const value = fields[key];
  if (!Number.isSafeInteger(value)) throw new ManagedShapeError(`${where}.${key} isn't a whole number`);
  return value as number;
}

function bool(fields: Fields, key: string, where: string): boolean {
  const value = fields[key];
  if (typeof value !== 'boolean') throw new ManagedShapeError(`${where}.${key} isn't true or false`);
  return value;
}

function list(fields: Fields, key: string, where: string): unknown[] {
  const value = fields[key];
  if (!Array.isArray(value)) throw new ManagedShapeError(`${where}.${key} isn't a list`);
  return value;
}

function readPart(value: unknown, where: string): ManagedPart {
  const fields = object(value, where);
  switch (fields.type) {
    case 'text':
      return { type: 'text', text: string(fields, 'text', where) };
    case 'tool_call':
      return { type: 'tool_call', id: string(fields, 'id', where), name: string(fields, 'name', where), arguments: fields.arguments };
    case 'tool_result':
      return { type: 'tool_result', callId: string(fields, 'callId', where), output: string(fields, 'output', where), isError: bool(fields, 'isError', where) };
    default:
      throw new ManagedShapeError(`${where}.type isn't text, tool_call or tool_result`);
  }
}

function readMessage(value: unknown, where: string): ManagedMessage {
  const fields = object(value, where);
  if (fields.role !== 'user' && fields.role !== 'assistant') throw new ManagedShapeError(`${where}.role isn't user or assistant`);
  const parts = list(fields, 'parts', where).map((part, i) => readPart(part, `${where}.parts[${i}]`));
  const providerContent = optionalString(fields, 'providerContent', where);
  return { role: fields.role, parts, ...(providerContent !== undefined && { providerContent }) };
}

/** POST /v1/ai/reply's body, checked: throws a ManagedShapeError, whose message says what's wrong. */
export function readManagedRequest(body: unknown): ManagedReplyRequest {
  const fields = object(body, 'request');
  const model = optionalString(fields, 'model', 'request');
  const toolChoice = optionalString(fields, 'toolChoice', 'request');
  const tools = list(fields, 'tools', 'request').map((tool, i) => {
    const where = `request.tools[${i}]`;
    const one = object(tool, where);
    return { name: string(one, 'name', where), description: string(one, 'description', where), inputSchema: object(one.inputSchema, `${where}.inputSchema`) };
  });
  const messages = list(fields, 'messages', 'request').map((message, i) => readMessage(message, `request.messages[${i}]`));
  if (messages[0]?.role !== 'user') throw new ManagedShapeError('request.messages must start with a user message');
  const { effort } = fields;
  if (effort !== undefined && !(MANAGED_EFFORTS as readonly unknown[]).includes(effort)) {
    throw new ManagedShapeError("request.effort isn't low, medium or high");
  }
  return {
    ...(model !== undefined && { model }), instructions: string(fields, 'instructions', 'request'), tools,
    ...(toolChoice !== undefined && { toolChoice }), messages, ...(effort !== undefined && { effort: effort as ManagedEffort }),
  };
}

/** The credits in an answer, checked. */
export function readManagedCredits(value: unknown, where = 'credits'): ManagedCredits {
  const fields = object(value, where);
  const periodEnd = optionalString(fields, 'periodEnd', where);
  const grants = fields.grants === undefined
    ? undefined
    : list(fields, 'grants', where).map((grant, i) => {
      const at = `${where}.grants[${i}]`;
      const one = object(grant, at);
      return { microcredits: count(one, 'microcredits', at), purchased: string(one, 'purchased', at), expires: string(one, 'expires', at) };
    });
  return {
    plan: string(fields, 'plan', where),
    unlimited: bool(fields, 'unlimited', where),
    allowanceMicrocredits: count(fields, 'allowanceMicrocredits', where),
    usedMicrocredits: count(fields, 'usedMicrocredits', where),
    topUpMicrocredits: count(fields, 'topUpMicrocredits', where),
    ...(grants !== undefined && { grants }),
    balanceMicrocredits: count(fields, 'balanceMicrocredits', where),
    available: bool(fields, 'available', where),
    ...(periodEnd !== undefined && { periodEnd }),
  };
}

/** A suspension in an answer, checked. */
export function readManagedSuspension(value: unknown, where = 'suspension'): ManagedSuspension {
  const fields = object(value, where);
  const since = optionalString(fields, 'since', where);
  let statement: StatementOfReasons | undefined;
  if (fields.statement !== undefined) {
    const at = `${where}.statement`;
    const one = object(fields.statement, at);
    const ground = string(one, 'ground', at);
    if (!(SUSPENSION_GROUNDS as readonly string[]).includes(ground)) throw new ManagedShapeError(`${at}.ground isn't LAW or TERMS`);
    statement = {
      facts: string(one, 'facts', at),
      automated: bool(one, 'automated', at),
      ground: ground as SuspensionGround,
      reference: string(one, 'reference', at),
      explanation: string(one, 'explanation', at),
      redress: string(one, 'redress', at),
    };
  }
  return { ...(since !== undefined && { since }), ...(statement !== undefined && { statement }) };
}

/** POST /v1/ai/reply's answer, checked. */
export function readManagedReply(body: unknown): ManagedReply {
  const fields = object(body, 'reply');
  const message = readMessage(fields.message, 'reply.message');
  if (message.role !== 'assistant') throw new ManagedShapeError("reply.message.role isn't assistant");
  const usage = object(fields.usage, 'reply.usage');
  return {
    message: { ...message, role: 'assistant' },
    model: string(fields, 'model', 'reply'),
    usage: {
      input: count(usage, 'input', 'reply.usage'),
      cacheRead: count(usage, 'cacheRead', 'reply.usage'),
      cacheWrite: count(usage, 'cacheWrite', 'reply.usage'),
      output: count(usage, 'output', 'reply.usage'),
    },
    chargedMicrocredits: count(fields, 'chargedMicrocredits', 'reply'),
    credits: readManagedCredits(fields.credits, 'reply.credits'),
  };
}

/** A refusal's body, as far as it can be read: its error, and its reason and credits if they check out. */
export function readManagedRefusal(body: unknown): Partial<ManagedRefusal> {
  if (!isObject(body)) return {};
  const reasons: readonly unknown[] = [CREDITS_EXHAUSTED, MODEL_NOT_IN_PLAN, RATE_LIMITED, AI_SUSPENDED];
  let credits: ManagedCredits | undefined;
  try {
    credits = body.credits === undefined ? undefined : readManagedCredits(body.credits);
  } catch {
    credits = undefined;
  }
  return {
    ...(typeof body.error === 'string' && { error: body.error }),
    ...(reasons.includes(body.reason) && { reason: body.reason as ManagedRefusal['reason'] }),
    ...(credits && { credits }),
    ...(Number.isSafeInteger(body.retryAfterSeconds) && (body.retryAfterSeconds as number) > 0 && { retryAfterSeconds: body.retryAfterSeconds as number }),
  };
}
