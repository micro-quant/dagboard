// Managed AI credits: the kinds of token a model call is charged for, a model's rates in credits,
// and what a call costs. A rate card lists the models a plan offers for its credits, with their
// rates: the account service keeps the card, and charges each call from it, and the assistant's
// model picker lists a plan's models from it, with what they cost. This module holds only the
// card's shape: the card itself is the paid side's, and the shell takes it from the edition's
// slots.

/** The kinds of token a model call is charged for. */
export const TOKEN_KINDS = ['input', 'cache_read', 'cache_write', 'output'] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

/** A model's rates: whole credits per million tokens of each kind. */
export type TokenRates = Record<TokenKind, number>;

/** A model of a rate card: the id users pick, its title, its rates, and the plans, by id, that offer it. */
export type CardModel = {
  id: string;
  title: string;
  credits_per_million: TokenRates;
  plans: string[];
};

/** A rate card: its models, in the order a picker lists them. */
export type CreditsCard = { models: readonly CardModel[] };

/** The card with no models: no plan offers a model for its credits. */
export const NO_CARD: CreditsCard = { models: [] };

/** The tokens of one model call, by kind. */
export type TokenUsage = Partial<Record<TokenKind, number>>;

/**
 * What a call costs in millionths of a credit: each kind's tokens times its rate. Credits are kept
 * in millionths, so that a short call isn't rounded up to a whole credit.
 */
export function microcredits(rates: TokenRates, usage: TokenUsage): number {
  return TOKEN_KINDS.reduce((sum, kind) => sum + (usage[kind] ?? 0) * rates[kind], 0);
}
