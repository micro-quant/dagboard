// The log of AI calls: every model call that the monoserver makes for the user, from the chat, a
// conversion, a brick suggestion or a code review, with what it took and what it cost at the
// model's list prices, so that a costly run can be explained and shared. It keeps the latest calls
// in memory only, and never the key or the conversation's text: a call's request is kept as its
// size alone.

import { aiModelPrice, costOf, type AiCallRecord, type AiUsage } from '@microquant/contracts/assistant';
import { messageOf } from '../errors.ts';
import type { Engine, EngineCredentials, EngineFactory, EngineRequest } from './engine.ts';

/** How many calls the log keeps: the oldest go first. */
export const MAX_AI_CALLS = 500;

export class AiCallLog {
  private readonly calls: AiCallRecord[] = [];
  private readonly max: number;
  private readonly now: () => Date;

  constructor({ max = MAX_AI_CALLS, now = () => new Date() }: { max?: number; now?: () => Date } = {}) {
    this.max = max;
    this.now = now;
  }

  /** The calls kept, oldest first. */
  list(): AiCallRecord[] {
    return this.calls.map((call) => ({ ...call }));
  }

  /** Makes the engines of `engines` record each of their calls here. */
  recording(engines: EngineFactory): EngineFactory {
    return (credentials) => new RecordedEngine(engines(credentials), credentials, this);
  }

  /** The `singleuser.AiCalls` methods, for the port router. */
  methods(): Record<string, (body: unknown) => Promise<unknown>> {
    return { 'singleuser.AiCalls/List': async () => ({ calls: this.list() }) };
  }

  add(call: Omit<AiCallRecord, 'at'>): void {
    this.calls.push({ at: this.now().toISOString(), ...call });
    if (this.calls.length > this.max) {
      this.calls.splice(0, this.calls.length - this.max);
    }
  }
}

// An engine whose calls the log records
class RecordedEngine implements Engine {
  private readonly engine: Engine;
  private readonly log: AiCallLog;
  private readonly vendor: AiCallRecord['vendor'];
  private readonly model: string;
  private readonly credentials: EngineCredentials;

  constructor(engine: Engine, credentials: EngineCredentials, log: AiCallLog) {
    this.engine = engine;
    this.credentials = credentials;
    this.log = log;
    this.vendor = 'managed' in credentials ? 'managed' : credentials.vendor;
    this.model = credentials.model ?? '';
  }

  async reply(request: EngineRequest): Promise<Awaited<ReturnType<Engine['reply']>>> {
    const sent = sizeOf(request);
    const agent = request.agent ?? 'The assistant';
    try {
      const answer = await this.engine.reply(request);
      this.log.add({ agent, vendor: this.vendor, model: this.model, ...this.priced(answer.usage), sent });
      return answer;
    } catch (err) {
      // An aborted call isn't the vendor's failure, and may never have reached it
      if (!request.signal.aborted) {
        // An answer cut off at the token limit is billed, and its error carries its tokens
        const { usage } = err as { usage?: AiUsage };
        this.log.add({ agent, vendor: this.vendor, model: this.model, ...this.priced(usage), sent, error: messageOf(err) });
      }
      throw err;
    }
  }

  // The answer's tokens, and their cost at the model's list prices with the user's own key
  private priced(usage: AiCallRecord['tokens']): Pick<AiCallRecord, 'tokens' | 'cost'> {
    if (usage === undefined) {
      return {};
    }
    const { credentials } = this;
    return 'managed' in credentials ? { tokens: usage } : { tokens: usage, cost: costOf(usage, aiModelPrice(credentials.vendor, credentials.model)) };
  }
}

// A request's size in characters, as the vendor gets it: the instructions, the tools' definitions
// and the conversation's parts
function sizeOf({ instructions, tools, messages }: EngineRequest): AiCallRecord['sent'] {
  return {
    instructions: instructions.length,
    tools: JSON.stringify(tools).length,
    conversation: messages.reduce((total, { parts, vendorContent }) => total + JSON.stringify(vendorContent ?? parts).length, 0),
  };
}
