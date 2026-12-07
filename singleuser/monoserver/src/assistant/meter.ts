// What a tool loop's model calls spend: the tokens each answer took, as the vendor counted them,
// and their cost estimated from the model's list prices. With a limit, the loop makes no further
// call once the estimate reaches it, so a long loop such as a conversion can't run up a large bill
// on the user's own key unnoticed.

import { costOf, type AiPrice, type AiSpend, type AiUsage } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';

/** The spend limit was reached: RESOURCE_EXHAUSTED, whose message says what was spent. */
export class SpendLimitReached extends RpcError {
  constructor(message: string) {
    super(Code.RESOURCE_EXHAUSTED, message);
    this.name = 'SpendLimitReached';
  }
}

export interface MeterOptions {
  /** The model's prices. Without them the meter counts tokens only, and has no limit. */
  price?: AiPrice;
  /** The most the calls may cost, in US dollars. Default: no limit. */
  limit?: number;
  /** What stops at the limit, such as "The conversion". */
  who: string;
}

/** The tokens and the estimated cost of a loop's model calls, shared by the loops of one call. */
export class Meter {
  private readonly price?: AiPrice;
  private readonly limit?: number;
  private readonly who: string;
  private readonly tokens: AiUsage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };

  constructor({ price, limit, who }: MeterOptions) {
    this.price = price;
    this.limit = price === undefined ? undefined : limit;
    this.who = who;
  }

  /** Counts an answer's tokens. */
  add(usage: AiUsage | undefined): void {
    if (usage === undefined) {
      return;
    }
    this.tokens.input += usage.input;
    this.tokens.cacheRead += usage.cacheRead;
    this.tokens.cacheWrite += usage.cacheWrite;
    this.tokens.output += usage.output;
  }

  /** What the calls have spent so far. */
  spent(): AiSpend {
    return { tokens: { ...this.tokens }, ...(this.price !== undefined && { cost: costOf(this.tokens, this.price) }) };
  }

  /** Throws SpendLimitReached once the estimated cost has reached the limit, before a further call. */
  check(): void {
    if (this.limit === undefined || this.price === undefined) {
      return;
    }
    const cost = costOf(this.tokens, this.price);
    if (cost >= this.limit) {
      throw new SpendLimitReached(
        `${this.who} stopped at its spend limit of ${dollars(this.limit)}, having spent about ${dollars(cost)} with your AI vendor. Raise the limit in the AI settings to let it go further.`,
      );
    }
  }
}

/** An amount in US dollars, to the cent. */
export const dollars = (amount: number): string => `$${amount.toFixed(2)}`;
