// The assistant with the user's own key: the engine interface, the vendors' engines
// (Anthropic's, OpenAI's, Gemini's and xAI's), the
// subscriber's managed engine and a scripted one for tests, the threads, the AI
// operations over the router, and the methods the router serves, the Operations method that runs
// one operation for the app in an AI client's frame among them.

export { ANTHROPIC_MESSAGES_URL, AnthropicEngine, classifyAnthropicError, vendorError, type AnthropicEngineOptions } from './anthropic.ts';
export { AiCallLog, MAX_AI_CALLS } from './calls.ts';
export { Chats, IndexedDBChatStorage, MAX_CHATS, MemoryChatStorage, type ChatStorage } from './chats.ts';
export { MAX_VENDOR_SAID, vendorSaid } from './vendor.ts';
export {
  AnswerTooLong, textOf, toolCallsOf, type Engine, type EngineCredentials, type EngineFactory, type EngineMessage, type EnginePart, type EngineRequest,
  type EngineTool, type KeyCredentials, type ManagedCredentials,
} from './engine.ts';
export { AI_CHAT_DOMAIN, THREAD_NOT_FOUND, THREAD_TOO_LONG } from './errors.ts';
export { classifyGeminiError, GEMINI_CALL, GeminiEngine, geminiUrl, type GeminiEngineOptions } from './gemini.ts';
export { ManagedEngine, managedError, managedReplyUrl, type ManagedEngineOptions } from './managed.ts';
export {
  ChatCompletionsEngine, classifyChatError, OPENAI_COMPLETIONS_URL, XAI_COMPLETIONS_URL, type ChatCompletionsEngineOptions,
} from './openai.ts';
export { OperationService } from './operation-service.ts';
export { Operations, type OperationGateway, type OperationResult } from './operations.ts';
export { calls, says, ScriptedEngine, type ScriptedTurn } from './scripted.ts';
export { AssistantService, vendorEngines, type AssistantServiceOptions } from './service.ts';
export {
  DEFAULT_THREAD_LIMITS, ThreadStore, type ChatMessage, type ChatOperation, type ChatThread, type ThreadLimits, type ThreadState,
  type ThreadStoreOptions,
} from './threads.ts';
