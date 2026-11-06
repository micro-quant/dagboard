// The assistant with the user's own key: AiChatService's methods and FunctionService's
// SuggestFunctionCode, as ai-assistant and faasd-central answer them, for the port router. The tool
// loop is ai-assistant's: the model may call the AI
// operations, each tool gets three attempts in a row (loop.ts), and writes run without
// asking, as in multi-user.
//
// The key arrives as metadata with AskQuestion and SuggestFunctionCode only
// (@microquant/contracts/assistant), or, for a subscriber with no key of their own, their Firebase
// ID token and the account service's origin (@microquant/contracts/managed-ai). It goes
// to the engine made for that call and nowhere else: the operations' calls carry no metadata, and
// nothing keeps the engine after the call.

import { create, type JsonValue } from '@bufbuild/protobuf';
import { createWidgets, instructionSections, instructionsMarkdown, operations as aiOperations } from '@microquant/contracts/ai';
import {
  AI_KEY_METADATA, AI_LANGUAGE_METADATA, AI_MODEL_METADATA, AI_VENDOR_METADATA, AI_VENDORS, DEFAULT_AI_MODELS, DEFAULT_AI_VENDOR, LINK_BRICK_PROMPT,
  withLinkBrickKind, type AiVendor,
} from '@microquant/contracts/assistant';
import { refText } from '@microquant/contracts/names';
import { AI_ACCOUNT_SERVICE_METADATA, AI_ACCOUNT_TOKEN_METADATA } from '@microquant/contracts/managed-ai';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import { FunctionCodeSchema } from '@microquant/contracts/shared/faasd';
import { toGatewayJson } from '../protojson.ts';
import { JsonFields } from '../request.ts';
import { AnthropicEngine } from './anthropic.ts';
import { textOf, toolCallsOf, type Engine, type EngineCredentials, type EngineFactory, type EngineMessage, type EngineTool } from './engine.ts';
import { keyMissing, threadNotFound } from './errors.ts';
import { GeminiEngine } from './gemini.ts';
import { ManagedEngine } from './managed.ts';
import { runToolLoop, Turns } from './loop.ts';
import { ChatCompletionsEngine, OPENAI_COMPLETIONS_URL, XAI_COMPLETIONS_URL } from './openai.ts';
import { ASSISTANT_LANGUAGES, Operations, UnknownOperation, type OperationGateway, type SourceNamespaces } from './operations.ts';
import { ThreadStore, type ChatMessage, type ChatOperation } from './threads.ts';

const CHAT = 'mq.ai_chat.AiChatService';
const SUGGEST = 'mq.faasd.FunctionService/SuggestFunctionCode';
// The one workspace's org, when a call names none
const ROOT_ORG = '_root';

/**
 * The system prompt: every instruction section, in order, and the create_widgets feature's, which
 * the single-user edition adds to its chat, since it installs widget packages.
 */
const INSTRUCTIONS = instructionsMarkdown([...instructionSections, ...createWidgets.instructions].map(({ id }) => id));

/**
 * The instructions, with the app's language where it isn't English. The chat answers in it unless
 * the user writes in another. A task the app asks for in English, such as a conversion, names
 * `what` the user reads of its answers instead, which the model writes in the app's language
 * whatever the language of the app's messages and of the code. The pseudo-locale, en-XA, is English.
 */
export function instructionsIn(instructions: string, language: string | undefined, what?: string): string {
  if (language === undefined || language === 'en' || !/^[a-z]{2,3}$/.test(language)) {
    return instructions;
  }
  const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(language) ?? language;
  const said = what === undefined
    ? `Answer in ${name}, unless the user writes in another language: then answer in theirs.`
    : `The user reads ${what} in the app, so write them in ${name}, though the app's messages to you are in English. Leave code, and the names in it, as they are.`;
  return `${instructions}\n\n# Language\n\nThe app is in ${name}. ${said}\n`;
}

const TOOLS: readonly EngineTool[] = [...aiOperations, ...createWidgets.operations].map(({ name, description, inputSchema }) => ({
  name, description, inputSchema,
}));

// Suggest Code answers with this tool, which gives the brick's name and code in one call
const SUGGEST_TOOL: EngineTool = {
  name: 'suggest_code',
  description: 'Gives the user the brick you wrote: its name and its complete code.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'A short name for the brick, in a few words.' },
      code: { type: 'string', description: "The brick's complete source code, following the Bricks instructions." },
    },
    required: ['name', 'code'],
    additionalProperties: false,
  },
};

// A Link Brick's Suggest Code tries the API first with this operation, as the chat does
const PROBE_TOOL = TOOLS.find(({ name }) => name === 'probe_url')!;
// How many times the model may answer in a Link Brick's Suggest Code: a few probes, then the code
const LINK_BRICK_TURNS = 8;

type Route = (body: unknown, context: CallContext) => Promise<JsonValue>;

export interface AssistantServiceOptions {
  /** Where the operations' calls go: the router. */
  gateway: OperationGateway;
  /** Makes each keyed call's engine. Default: vendorEngines() on the global fetch. */
  engines?: EngineFactory;
  threads?: ThreadStore;
  /** How many times the model may answer in one question before the assistant gives up. Default: 30. */
  maxTurns?: number;
  /** The namespaces of the sources the user added, and the libraries the app names short (SourceNamespaces). Default: none. */
  sources?: SourceNamespaces;
}

export class AssistantService {
  private readonly gateway: OperationGateway;
  private readonly operations: Operations;
  private readonly engines: EngineFactory;
  private readonly threads: ThreadStore;
  private readonly maxTurns: number;

  constructor({ gateway, engines = vendorEngines(), threads = new ThreadStore(), maxTurns = 30, sources }: AssistantServiceOptions) {
    this.gateway = gateway;
    this.operations = new Operations(gateway, sources);
    this.engines = engines;
    this.threads = threads;
    this.maxTurns = maxTurns;
  }

  /** The gateway methods served, `<pkg.Service>/<Method>`, each from a request body and the call's context to its answer. */
  methods(): Record<string, Route> {
    return {
      [`${CHAT}/CreateThread`]: async (body) => this.createThread(body),
      [`${CHAT}/AskQuestion`]: (body, context) => this.askQuestion(body, context),
      [`${CHAT}/GetChatHistory`]: async (body) => this.getChatHistory(body),
      [SUGGEST]: (body, context) => this.suggestFunctionCode(body, context),
    };
  }

  /** CreateThreadRequest → CreateThreadResponse. The first message is the thread's first question. */
  createThread(body: unknown): JsonValue {
    const req = JsonFields.of(body, 'CreateThreadRequest');
    return json({ thread: this.threads.create(req.string('thread_name'), req.string('initial_message')) });
  }

  /** GetChatHistoryRequest → GetChatHistoryResponse. */
  getChatHistory(body: unknown): JsonValue {
    return json(this.threads.history(JsonFields.of(body, 'GetChatHistoryRequest').string('thread_id')));
  }

  /**
   * AskQuestionRequest → AskQuestionResponse. A thread the monoserver doesn't have is rebuilt from
   * the history the request resends, as a new thread, or is THREAD_NOT_FOUND without one.
   */
  async askQuestion(body: unknown, { metadata, signal }: CallContext): Promise<JsonValue> {
    const req = JsonFields.of(body, 'AskQuestionRequest');
    const history = historyOf(req);
    const credentials = credentialsOf(metadata);
    const threadId = req.string('thread_id');
    if (threadId === '') {
      throw new RpcError(Code.INVALID_ARGUMENT, 'threadId is required');
    }
    const question = req.string('question');
    let state = this.threads.get(threadId);
    if (state === undefined) {
      if (history.length === 0) {
        throw threadNotFound();
      }
      state = this.threads.rebuild(history);
    }
    // The question that repeats the thread's last message, which nothing answered yet, is that
    // message: CreateThread's first message, or a rebuilt history's, as the app sends both
    const asked = repeats(state.messages, question) ? state.messages.slice(0, -1) : state.messages;
    this.threads.checkRoom({ ...state, messages: asked }, question);

    const instructions = instructionsIn(INSTRUCTIONS, metadata[AI_LANGUAGE_METADATA]);
    const operations: ChatOperation[] = [];
    let text: string;
    try {
      text = await this.answer(credentials, instructions, metadata['mq-org'] || ROOT_ORG, asked, question, operations, signal);
    } catch (err) {
      // A question that stops after its tools made something is kept, with what it made, so the
      // app shows and opens it, and the next question builds on it
      if (operations.length === 0 || signal.aborted) {
        throw err;
      }
      text = stoppedText(err instanceof RpcError ? err.message : undefined, operations);
    }
    const answer = this.threads.message('assistant', text, operations);
    if (asked === state.messages) {
      this.threads.save(state, this.threads.message('user', question), answer);
    } else {
      this.threads.save(state, answer);
    }
    return json({ response: answer, thread: state.thread });
  }

  /**
   * SuggestionPrompt → FunctionCode: one call to the model, with the Bricks instructions and the
   * runtime's language and packages, for the code and its name. The id is
   * `suggestedcode.<NAME>`, as faasd-central answers. A prompt that starts with LINK_BRICK_PROMPT
   * asks for a Link Brick: the Link Bricks instructions too, with probe_url to try the API
   * before the code, and the code keeps its `brick_kind`.
   */
  async suggestFunctionCode(body: unknown, { metadata, signal }: CallContext): Promise<JsonValue> {
    const req = JsonFields.of(body, 'SuggestionPrompt');
    const credentials = credentialsOf(metadata);
    const runtime = req.message('runtime_env_id') ?? JsonFields.of({}, 'SuggestionPrompt.runtime_env_id');
    const id = { org: runtime.string('org'), bucket: runtime.string('bucket'), name: runtime.string('name') };
    const { items = [] } = (await this.gateway.unary('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironmentDetails', id, {
      metadata: {}, signal,
    })) as { items?: { language?: string; languageVersion?: string; dependencies?: { name?: string; version?: string }[] }[] };
    const [details] = items;
    if (details === undefined) {
      throw new RpcError(Code.NOT_FOUND, `No runtime environment ${id.org}.${id.bucket}/${id.name}`);
    }
    if (!ASSISTANT_LANGUAGES.includes(details.language ?? '')) {
      throw new RpcError(Code.FAILED_PRECONDITION, `The assistant writes bricks in Python only for now, not in ${details.language}.`);
    }
    const packages = (details.dependencies ?? []).map(({ name, version }) => `${name}==${version}`).join(', ') || 'none';
    const prompt = req.string('prompt');
    const messages: EngineMessage[] = [{ role: 'user', parts: [{ type: 'text', text: prompt }] }];
    const engine = this.engines(credentials);
    let suggestion: { name: string; code: string };
    if (prompt.startsWith(LINK_BRICK_PROMPT)) {
      const runtimeRef = refText({ kind: 'function', ...id });
      const instructions = [
        instructionsMarkdown(['bricks', 'link-bricks']),
        `# The runtime\n\nWrite the brick for this runtime: language ${details.language}, version ${details.languageVersion}, packages ${packages}. ` +
          `Its ref, for ${PROBE_TOOL.name}, is ${runtimeRef}.\n`,
        `# Your answer\n\nTry the API with ${PROBE_TOOL.name} first, as the Link Bricks section says. Then call ${SUGGEST_TOOL.name} once, ` +
          "with the brick's name and its complete code, which marks it with `brick_kind = 'link'`.\n",
      ].join('\n');
      suggestion = withKind(await this.suggestLinkBrick(engine, instructions, messages, metadata['mq-org'] || ROOT_ORG, signal), details.language);
    } else {
      const instructions = [
        instructionsMarkdown(['bricks']),
        `# The runtime\n\nWrite the brick for this runtime: language ${details.language}, version ${details.languageVersion}, packages ${packages}.\n`,
        `# Your answer\n\nCall ${SUGGEST_TOOL.name} once, with the brick's name and its complete code.\n`,
      ].join('\n');
      suggestion = suggestionOf(await engine.reply({ instructions, tools: [SUGGEST_TOOL], messages, signal }));
    }
    const { name, code } = suggestion;
    const functionId = `suggestedcode.${(name.trim() || 'suggestion').replaceAll(' ', '_').toUpperCase()}`;
    return toGatewayJson(FunctionCodeSchema, create(FunctionCodeSchema, { functionId, code }));
  }

  // A Link Brick's suggestion: the tool loop over probe_url, until the model calls suggest_code
  private async suggestLinkBrick(
    engine: Engine, instructions: string, messages: EngineMessage[], org: string, signal: AbortSignal,
  ): Promise<{ name: string; code: string }> {
    let suggested: { name: string; code: string } | undefined;
    const { last } = await runToolLoop({
      engine, instructions, tools: [PROBE_TOOL, SUGGEST_TOOL], messages, signal,
      turns: new Turns(LINK_BRICK_TURNS, 'The assistant', 'any code'),
      who: 'The assistant',
      run: async (name, args) => {
        if (name === SUGGEST_TOOL.name) {
          suggested = suggestCall(args);
          return { output: 'Given to the user.', done: true };
        }
        if (name !== PROBE_TOOL.name) {
          throw new UnknownOperation(name);
        }
        return { output: (await this.operations.run(name, args, org, signal)).output };
      },
    });
    return suggested ?? suggestionOf(last);
  }

  // The tool loop over the operations, for one question, which adds what they make to `operations`
  private async answer(
    credentials: EngineCredentials, instructions: string, org: string, history: readonly ChatMessage[], question: string,
    operations: ChatOperation[], signal: AbortSignal,
  ): Promise<string> {
    const messages: EngineMessage[] = [
      ...history.map(({ role, content }): EngineMessage => ({ role: role === 'assistant' ? 'assistant' : 'user', parts: [{ type: 'text', text: content }] })),
      { role: 'user', parts: [{ type: 'text', text: question }] },
    ];
    const { last } = await runToolLoop({
      engine: this.engines(credentials), instructions, tools: TOOLS, messages, signal,
      turns: new Turns(this.maxTurns, 'The assistant', 'an answer'),
      who: 'The assistant',
      run: async (name, args) => {
        const { output, operation } = await this.operations.run(name, args, org, signal);
        if (operation !== undefined) {
          operations.push(operation);
        }
        return { output };
      },
    });
    return textOf(last);
  }
}

// What each operation that writes made, as the stopped answer names it
const MADE: Record<string, string> = { create_function: 'the Logic Brick', save_dagboard: 'the dagboard', create_widget: 'the widget' };

/**
 * The answer of a question that stopped, for `reason` when there's one for people, after its
 * operations made something: what it made, by the names people see, which the next question's
 * model reads in the thread. ai-assistant's chat.go writes the same.
 */
function stoppedText(reason: string | undefined, operations: readonly ChatOperation[]): string {
  const made = [...new Set(operations.map(({ type, id }) => `${MADE[type] ?? type} \`${type === 'create_widget' ? id : shownRef(id)}\``))];
  const list = made.length === 1 ? made[0] : `${made.slice(0, -1).join(', ')} and ${made.at(-1)}`;
  const why = reason === undefined || reason.trim() === '' ? '' : `\n\nWhy it stopped: ${reason}`;
  return `I stopped before I finished, after I made ${list}. Ask me to go on from there.${why}`;
}

// A stored id as people see it, or as it is when it doesn't read
function shownRef(id: string): string {
  try {
    return refText(id);
  } catch {
    return id;
  }
}

/** The engines for the vendors the assistant supports, fetching with `fetcher`. Default: the global fetch. */
export function vendorEngines(fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init)): EngineFactory {
  return (credentials) => {
    if ('managed' in credentials) {
      const { managed: { service, token }, model } = credentials;
      return new ManagedEngine({ service, token, model, fetch: fetcher });
    }
    const { vendor, model, key } = credentials;
    switch (vendor) {
      case 'anthropic':
        return new AnthropicEngine({ key, model, fetch: fetcher });
      case 'openai':
        return new ChatCompletionsEngine({ url: OPENAI_COMPLETIONS_URL, key, model, fetch: fetcher });
      case 'gemini':
        return new GeminiEngine({ key, model, fetch: fetcher });
      case 'xai':
        return new ChatCompletionsEngine({ url: XAI_COMPLETIONS_URL, key, model, fetch: fetcher });
    }
  };
}

/**
 * The vendor, model and key a keyed call carries, or else the subscriber's sign-in for their managed
 * AI: FAILED_PRECONDITION, with AI_KEY_MISSING, with neither. The user's own key comes
 * first, so it's never charged.
 */
export function credentialsOf(metadata: Record<string, string>): EngineCredentials {
  const key = metadata[AI_KEY_METADATA] ?? '';
  const token = metadata[AI_ACCOUNT_TOKEN_METADATA] ?? '';
  const service = metadata[AI_ACCOUNT_SERVICE_METADATA] ?? '';
  if (key === '' && token !== '' && service !== '') {
    const model = metadata[AI_MODEL_METADATA] ?? '';
    return { managed: { service, token }, ...(model === '' ? {} : { model }) };
  }
  if (key === '') {
    throw keyMissing();
  }
  const vendor = (metadata[AI_VENDOR_METADATA] || DEFAULT_AI_VENDOR) as AiVendor;
  if (!AI_VENDORS.includes(vendor)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `The assistant doesn't support the AI vendor ${vendor}`);
  }
  return { vendor, model: metadata[AI_MODEL_METADATA] || DEFAULT_AI_MODELS[vendor], key };
}

// Whether the thread's last message is the user's question, with no answer after it
function repeats(messages: readonly ChatMessage[], question: string): boolean {
  const last = messages.at(-1);
  return last?.role === 'user' && last.content === question;
}

// AskQuestionRequest.history: the roles and text of a thread the app resends
function historyOf(req: JsonFields): { role: string; content: string }[] {
  const history = req.value('history') ?? [];
  if (!Array.isArray(history)) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'AskQuestionRequest.history must be a list of messages');
  }
  return history.map((message, i) => {
    const fields = JsonFields.of(message, `AskQuestionRequest.history[${i}]`);
    return { role: fields.string('role'), content: fields.string('content') };
  });
}

// The brick that a suggest_code call gives, or an error the model reads for a call with no code
function suggestCall(args: unknown): { name: string; code: string } {
  const { name, code } = (args ?? {}) as { name?: unknown; code?: unknown };
  if (typeof code !== 'string' || code.trim() === '') {
    throw new Error("code must be the brick's complete code");
  }
  return { name: typeof name === 'string' ? name : '', code };
}

// A Link Brick's suggestion, with the brick_kind of the runtime's language
function withKind({ name, code }: { name: string; code: string }, language: string | undefined): { name: string; code: string } {
  return { name, code: withLinkBrickKind(code, language) };
}

// The brick the model suggested: from its suggest_code call, or else from the first code block
// in its text, as faasd-central reads GPT's answer
function suggestionOf(reply: EngineMessage): { name: string; code: string } {
  for (const { name, arguments: args } of toolCallsOf(reply)) {
    if (name === SUGGEST_TOOL.name) {
      try {
        return suggestCall(args);
      } catch {
        // A call with no code: the code block, if any
      }
    }
  }
  const block = /```(.*?)```/s.exec(textOf(reply));
  if (block === null) {
    throw new RpcError(Code.INTERNAL, "The model didn't suggest any code. Try rephrasing the prompt.");
  }
  return { name: '', code: block[1].replace(/^python3?\n/i, '') };
}

// The JSON of a value whose type is the gateway's JSON of an enterprise message
const json = (value: object): JsonValue => value as JsonValue;
