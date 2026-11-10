// What the paid side gives the app, and how the pages read it. The paid tiers' tables are closed
// source: `#paid` is the module that gives them, the free build's (paid.ts) or, in a build whose
// tree has the paid side, its own (vite/paid.ts). The pages import `PAID` from `#paid`, and these
// types and readers from here, so they show the same either way.

/** How a paid tier is offered: by invitation only, or open to anyone. */
export type OfferKind = 'invite' | 'open';

/** A cloud marketplace that sells the paid tiers: its id, its name, and its listing's address, or null while there's none. */
export interface Marketplace {
  id: string;
  title: string;
  url: string | null;
}

/** What the paid side gives the app. */
export interface PaidSlots {
  /** Each paid tier's offer, by its plan id: a tier it doesn't name starts by invitation. */
  offers: Record<string, OfferKind>;
  /** The marketplaces that sell the paid tiers, in the order the pages list them. */
  marketplaces: readonly Marketplace[];
}

/** How the tier of plan id `tier` is offered: `invite` for one `offers` doesn't name, so no tier opens by mistake. */
export function offerOf(tier: string, offers: PaidSlots['offers']): OfferKind {
  return Object.hasOwn(offers, tier) ? offers[tier]! : 'invite';
}

/** The marketplaces whose listings are live, in the list's order. */
export function listedMarketplaces(list: readonly Marketplace[]): Marketplace[] {
  return list.filter((marketplace) => marketplace.url !== null);
}
