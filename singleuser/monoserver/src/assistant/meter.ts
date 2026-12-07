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

// What the loops of one call have spent together, which every model's meter adds to
interface Tally {
  tokens: AiUsage;
  /** The estimated cost so far, each answer priced at its model's prices. */
  cost: number;
}

/**
 * The tokens and the estimated cost of a loop's model calls, shared by the loops of one call. A
 * call whose loops use more than one model gives each model's loops a meter priced for it, with
 * priced(), and they all add to one total and stop at one limit.
 */
export class Meter {
  private readonly price?: AiPrice;
  private readonly limit?: number;
  private readonly who: string;
  private readonly tally: Tally;

  constructor({ price, limit, who }: MeterOptions, tally: Tally = { tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, cost: 0 }) {
    this.price = price;
    this.limit = price === undefined ? undefined : limit;
    this.who = who;
    this.tally = tally;
  }

  /** A meter for another model's calls, at its prices, which adds to this one's total and stops at its limit. */
  priced(price: AiPrice): Meter {
    return this.price === undefined ? this : new Meter({ price, limit: this.limit, who: this.who }, this.tally);
  }

  /** Counts an answer's tokens, and its cost at this meter's prices. */
  add(usage: AiUsage | undefined): void {
    if (usage === undefined) {
      return;
    }
    const { tokens } = this.tally;
    tokens.input += usage.input;
    tokens.cacheRead += usage.cacheRead;
    tokens.cacheWrite += usage.cacheWrite;
    tokens.output += usage.output;
    if (this.price !== undefined) {
      this.tally.cost += costOf(usage, this.price);
    }
  }

  /** What the calls have spent so far. */
  spent(): AiSpend {
    return { tokens: { ...this.tally.tokens }, ...(this.price !== undefined && { cost: this.tally.cost }) };
  }

  /** Throws SpendLimitReached once the estimated cost has reached the limit, before a further call. */
  check(): void {
    if (this.limit === undefined) {
      return;
    }
    const { cost } = this.tally;
    if (cost >= this.limit) {
      throw new SpendLimitReached(
        `${this.who} stopped at its spend limit of ${dollars(this.limit)}, having spent about ${dollars(cost)} with your AI vendor. Raise the limit in the AI settings to let it go further.`,
      );
    }
  }
}

/** An amount in US dollars, to the cent. */
export const dollars = (amount: number): string => `$${amount.toFixed(2)}`;
