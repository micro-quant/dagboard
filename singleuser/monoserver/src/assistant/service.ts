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
import { instructionsMarkdown } from '@microquant/contracts/ai';
import { AI_LANGUAGE_METADATA, LINK_BRICK_PROMPT } from '@microquant/contracts/assistant';
import { READ_INSTRUCTIONS } from '@microquant/contracts/mcp-app';
import { refText } from '@microquant/contracts/names';
import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import { FunctionCodeSchema } from '@microquant/contracts/shared/faasd';
import { toGatewayJson } from '../protojson.ts';
import { JsonFields } from '../request.ts';
import { textOf, type Engine, type EngineCredentials, type EngineFactory, type EngineMessage } from './engine.ts';
import { threadNotFound } from './errors.ts';
import { runToolLoop, Turns } from './loop.ts';
import { ASSISTANT_LANGUAGES, Operations, UnknownOperation, type OperationGateway, type SourceNamespaces } from './operations.ts';
import { briefListing } from './operations/brief.ts';
import { historyOf, INSTRUCTIONS, instructionsIn, readInstructions, repeats, stoppedText, TOOLS } from './service/chat.ts';
import { credentialsOf, everydayCredentials, vendorEngines } from './service/engines.ts';
import { LINK_BRICK_TURNS, PROBE_TOOL, SUGGEST_TOOL, suggestCall, suggestionOf, withKind } from './service/suggest.ts';
import { ThreadStore, type ChatMessage, type ChatOperation } from './threads.ts';

export { instructionsIn } from './service/chat.ts';
export { credentialsOf, EVERYDAY_MODEL, everydayCredentials, vendorEngines } from './service/engines.ts';

const CHAT = 'mq.ai_chat.AiChatService';
const SUGGEST = 'mq.faasd.FunctionService/SuggestFunctionCode';
// The one workspace's org, when a call names none
const ROOT_ORG = '_root';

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
    // A brick's suggestion is everyday work, on the everyday model where the user's costs more
    const engine = this.engines(everydayCredentials(credentials)?.credentials ?? credentials);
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
      suggestion = suggestionOf(await engine.reply({ instructions, tools: [SUGGEST_TOOL], messages, agent: 'Suggest Code', signal }));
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
      // The chat is everyday work, on the everyday model where the user's costs more
      engine: this.engines(everydayCredentials(credentials)?.credentials ?? credentials), instructions, tools: TOOLS, messages, signal,
      // At medium effort, as a conversion's agents: the model's own default has it think at length
      // before each answer of a long tool loop, which costs more than it adds
      effort: 'medium',
      turns: new Turns(this.maxTurns, 'The assistant', 'an answer'),
      who: 'The assistant',
      run: async (name, args) => {
        if (name === READ_INSTRUCTIONS) {
          return { output: readInstructions(args) };
        }
        // Every brick in brief, as a conversion lists them, since their full metadata is long
        if (name === 'list_functions') {
          return { output: briefListing((await this.operations.run(name, args, org, signal)).output) };
        }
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

// The JSON of a value whose type is the gateway's JSON of an enterprise message
const json = (value: object): JsonValue => value as JsonValue;
