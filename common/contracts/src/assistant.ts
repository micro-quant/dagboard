// The single-user assistant's own key: what the app's backend-worker sends the
// monoserver with the calls that need the user's AI key, and how the monoserver says that the key
// is missing or refused. The key travels as call metadata, over the postMessage RPC (rpc.ts), with
// AskQuestion, SuggestFunctionCode, the conversion of code to import and the review of code
// from outside the workspace only, and the monoserver keeps no copy after the call.
//
// Both ends are here because backend-worker and the monoserver may share only the contracts.

/** The AI vendors the assistant calls with the user's own key: Anthropic, OpenAI, Google's Gemini and xAI's Grok. */
export type AiVendor = 'anthropic' | 'openai' | 'gemini' | 'xai';

/** A model's list prices, in US dollars per million tokens, from which the app estimates what a call cost. */
export interface AiPrice {
  /** Input that isn't read from the vendor's cache. */
  input: number;
  /** Input read from the vendor's cache. */
  cacheRead: number;
  /** Input written to the vendor's cache, for the vendors that charge for it. */
  cacheWrite: number;
  /** Output, thinking included. */
  output: number;
}

/** A model that the Link AI dialog offers. */
export interface AiModel {
  /** The vendor's name for it, which the calls send. */
  id: string;
  /** Its name, as the app shows it. */
  label: string;
  /** Its list prices, when known. A model without them is priced at UNKNOWN_MODEL_PRICE. */
  price?: AiPrice;
}

/** A vendor, as the Link AI dialog shows it. */
export interface AiProvider {
  /** Its name, as the app shows it. */
  label: string;
  /** The page of its console where the user makes an API key. */
  console: string;
  /** How its API keys start, which the key's field shows. */
  keyPrefix: string;
  /** The origin of its API, the only one its engine fetches, which the app's CSP names. */
  api: string;
  /** The models to pick from, the default first. */
  models: readonly AiModel[];
}

/**
 * The vendors that the Link AI dialog lists and the assistant calls, each with its engine in the
 * monoserver and its API's origin in the app's CSP. Each vendor's
 * models are configurable defaults, a vendor's best first, and the user picks among them.
 */
export const AI_PROVIDERS: Readonly<Record<AiVendor, AiProvider>> = {
  anthropic: {
    label: 'Anthropic',
    console: 'https://platform.claude.com/settings/keys',
    keyPrefix: 'sk-ant-',
    api: 'https://api.anthropic.com',
    // Opus first, the assistant's default model
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', price: { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 } },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', price: { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 } },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', price: { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 } },
    ],
  },
  openai: {
    label: 'OpenAI',
    console: 'https://platform.openai.com/api-keys',
    keyPrefix: 'sk-',
    api: 'https://api.openai.com',
    models: [
      { id: 'gpt-5.5', label: 'GPT-5.5', price: { input: 5, cacheRead: 0.5, cacheWrite: 0, output: 30 } },
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', price: { input: 0.75, cacheRead: 0.075, cacheWrite: 0, output: 4.5 } },
    ],
  },
  gemini: {
    label: 'Google Gemini',
    console: 'https://aistudio.google.com/apikey',
    keyPrefix: 'AIza',
    api: 'https://generativelanguage.googleapis.com',
    models: [
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro', price: { input: 2, cacheRead: 0.2, cacheWrite: 0, output: 12 } },
      { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash' },
    ],
  },
  xai: {
    label: 'xAI Grok',
    console: 'https://console.x.ai',
    keyPrefix: 'xai-',
    api: 'https://api.x.ai',
    models: [
      { id: 'grok-4.5', label: 'Grok 4.5' },
      { id: 'grok-4.3', label: 'Grok 4.3', price: { input: 1.25, cacheRead: 0.2, cacheWrite: 0, output: 2.5 } },
    ],
  },
};

/** The vendors, in the order the Link AI dialog lists them. */
export const AI_VENDORS = Object.keys(AI_PROVIDERS) as readonly AiVendor[];

/** Each vendor's name, as the app shows it. */
export const AI_VENDOR_NAMES = Object.fromEntries(
  AI_VENDORS.map((vendor) => [vendor, AI_PROVIDERS[vendor].label]),
) as Readonly<Record<AiVendor, string>>;

export const DEFAULT_AI_VENDOR: AiVendor = 'anthropic';

/** The origins of the vendors' APIs, which the app's CSP lets the assistant call. */
export const AI_API_ORIGINS: readonly string[] = AI_VENDORS.map((vendor) => AI_PROVIDERS[vendor].api);

/** Each vendor's model when the user has chosen none: its first. */
export const DEFAULT_AI_MODELS = Object.fromEntries(
  AI_VENDORS.map((vendor) => [vendor, AI_PROVIDERS[vendor].models[0]!.id]),
) as Readonly<Record<AiVendor, string>>;

/**
 * The prices that a model without known prices is estimated at: the dearest of the listed models'
 * rates, so that a spend limit stops such a model early rather than late.
 */
export const UNKNOWN_MODEL_PRICE: AiPrice = { input: 5, cacheRead: 0.5, cacheWrite: 6.25, output: 30 };

/** A model's list prices: its own, or UNKNOWN_MODEL_PRICE for a model the vendor's list doesn't have or doesn't price. */
export function aiModelPrice(vendor: AiVendor, model: string): AiPrice {
  return AI_PROVIDERS[vendor].models.find(({ id }) => id === model)?.price ?? UNKNOWN_MODEL_PRICE;
}

/** The tokens that calls to a model took, as the vendor counted them. */
export interface AiUsage {
  /** Input not read from the vendor's cache, cache writes excluded. */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  /** Output, thinking included. */
  output: number;
}

/** What calls have spent so far: their tokens, and their cost estimated from list prices, in US dollars. */
export interface AiSpend {
  tokens: AiUsage;
  /** Absent when the calls go to a subscriber's managed AI, whose credits the account service counts. */
  cost?: number;
}

/**
 * One model call that the monoserver made for the user, as its log of AI calls keeps it
 * (AI_CALLS_LIST): what it took and cost, never the key or the conversation's text.
 */
export interface AiCallRecord {
  /** When the answer came, or the call failed, as an ISO 8601 time. */
  at: string;
  /** What made the call, such as "The assistant" or "The notebook specialist". */
  agent: string;
  /** The vendor, or "managed" for a subscriber's credits. */
  vendor: AiVendor | 'managed';
  model: string;
  /** The tokens of the answer, as the vendor counted them, where it said. */
  tokens?: AiUsage;
  /** The estimated cost at the model's list prices, in US dollars. Absent for a subscriber's credits. */
  cost?: number;
  /** The request's size, in characters: its instructions, its tools' definitions and its conversation. */
  sent: { instructions: number; tools: number; conversation: number };
  /** Why the call failed, when it did. */
  error?: string;
}

/** The method that lists the latest AI calls, oldest first: `{}` → `{ calls: AiCallRecord[] }`. */
export const AI_CALLS_LIST = 'singleuser.AiCalls/List';

/** A chat the single-user edition keeps in the browser, as its list of saved chats gives it. */
export interface SavedChat {
  /** The chat's thread id, which CHATS_OPEN opens. */
  id: string;
  /** Its first question, cut short. */
  title: string;
  /** When it last changed, in RFC 3339. */
  updatedAt: string;
  /** How many messages it has, questions and answers. */
  messages: number;
}

/** The method that lists the saved chats, the latest first: `{}` → `{ chats: SavedChat[] }`. */
export const CHATS_LIST = 'singleuser.Chats/List';
/** The method that opens a saved chat to ask in again: `{ id }` → `{ thread: ChatThreadJson }`, or NOT_FOUND. */
export const CHATS_OPEN = 'singleuser.Chats/Open';
/** The method that deletes a saved chat: `{ id }` → `{}`. */
export const CHATS_DELETE = 'singleuser.Chats/Delete';

/** The estimated cost of `usage` at `price`, in US dollars. */
export const costOf = (usage: AiUsage, price: AiPrice): number =>
  (usage.input * price.input + usage.cacheRead * price.cacheRead + usage.cacheWrite * price.cacheWrite + usage.output * price.output) / 1e6;

/** The metadata that carries the most, in US dollars, that one conversion of code to import may spend with the user's own key. */
export const AI_SPEND_LIMIT_METADATA = 'ai-spend-limit';
/** The spend limit of a conversion when the user has set none, in US dollars. */
export const DEFAULT_SPEND_LIMIT = 7;
/** The least and the most a spend limit may be, in US dollars. */
export const MIN_SPEND_LIMIT = 0.1;
export const MAX_SPEND_LIMIT = 100;

/**
 * The spend limit that metadata carries, in US dollars: DEFAULT_SPEND_LIMIT when it carries none,
 * and a number outside MIN_SPEND_LIMIT and MAX_SPEND_LIMIT brought within them.
 */
export function spendLimitOf(metadata: Record<string, string>): number {
  const text = metadata[AI_SPEND_LIMIT_METADATA]?.trim() ?? '';
  const asked = Number(text);
  if (text === '' || !Number.isFinite(asked)) {
    return DEFAULT_SPEND_LIMIT;
  }
  return Math.min(MAX_SPEND_LIMIT, Math.max(MIN_SPEND_LIMIT, asked));
}

/** A model's name, as the app shows it: its label, or its id when the vendor's list doesn't have it. */
export function aiModelLabel(vendor: AiVendor, model: string): string {
  return AI_PROVIDERS[vendor].models.find(({ id }) => id === model)?.label ?? model;
}

/** The metadata that carries the user's key, with the methods in KEYED_METHODS only. */
export const AI_KEY_METADATA = 'ai-key';
/** The metadata that names the key's vendor, an AiVendor. */
export const AI_VENDOR_METADATA = 'ai-vendor';
/** The metadata that names the model to ask. */
export const AI_MODEL_METADATA = 'ai-model';
/** The metadata that names the app's language, such as `it`, which the assistant answers in unless the user writes in another. */
export const AI_LANGUAGE_METADATA = 'ai-language';

/**
 * The only methods whose calls carry the key: the assistant's question, Suggest Code, the
 * conversion of code to import (CONVERT_CODE in code-import.ts), and the review of code from
 * outside the workspace (REVIEW_FILES in code-review.ts).
 */
export const KEYED_METHODS: readonly string[] = [
  'mq.ai_chat.AiChatService/AskQuestion', 'mq.faasd.FunctionService/SuggestFunctionCode', 'singleuser.CodeImport/Convert',
  'singleuser.CodeReview/Review',
];

/** The domain of the google.rpc.ErrorInfo that the monoserver's key errors carry. */
export const AI_KEY_ERROR_DOMAIN = 'singleuser.assistant';
/** The call carried no key: FAILED_PRECONDITION. The app asks the user for one. */
export const AI_KEY_MISSING = 'AI_KEY_MISSING';
/** The vendor refused the key: UNAUTHENTICATED, or PERMISSION_DENIED when the key can't use the model. */
export const AI_KEY_REFUSED = 'AI_KEY_REFUSED';
/**
 * The model's tool calls stopped the answer: INTERNAL, with a message for people that says which
 * tool failed, unlike an unexpected INTERNAL's.
 */
export const AI_TOOLS_FAILED = 'AI_TOOLS_FAILED';

/**
 * How Suggest Code's prompt starts when it asks for a Link Brick, as SuggestionPrompt has no
 * field for the kind: the single-user assistant writes it with the Link Bricks instructions and
 * probe_url, and keeps its `brick_kind`. The rest of the prompt asks for a Link Brick in words, for
 * an assistant that doesn't read this.
 */
export const LINK_BRICK_PROMPT = 'A Link Brick: ';

/**
 * A Link Brick's code with its `brick_kind`, which bridge-core reads: as it is when it sets
 * one, else with Python's or R's line at its end.
 */
export function withLinkBrickKind(code: string, language = 'python'): string {
  if (/^brick_kind\s*(=|<-)/m.test(code)) {
    return code;
  }
  const line = language === 'r' ? 'brick_kind <- "link"' : "brick_kind = 'link'";
  return `${code.trimEnd()}\n\n${line}\n`;
}
