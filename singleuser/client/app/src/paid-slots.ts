// What the paid side gives the app, and how the pages and the shell read it. The paid tiers' tables
// and screens are closed source: `#paid` is the module that gives them, the free build's (paid.ts)
// or, in a build whose tree has the paid side, its own (vite/paid.ts). The pages import `PAID` from
// `#paid`, and these types and readers from here, so they show the same either way. The paid
// side's screens, `ui`, fill the app's slots for them: its pages, its part of Settings → Account,
// what the assistant offers once the AI credits run out, and their translations.

import type { CreditsCard } from '@microquant/contracts/credits';
import type { Catalog } from '@microquant/model/core/i18n/locale';
import type { AssistantCreditsOffer } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import type { ComponentType } from 'react';
import type { AccountConfig } from './account/config.ts';
import type { Session } from './account/types.ts';

/** How a paid tier is offered: by invitation only, or open to anyone. */
export type OfferKind = 'invite' | 'open';

/** A cloud marketplace that sells the paid tiers: its id, its name, and its listing's address, or null while there's none. */
export interface Marketplace {
  id: string;
  title: string;
  url: string | null;
}

/** A paid tier that starts by invitation, whose invite the Pro & Enterprise page asks for. */
export type InterestTier = 'pro' | 'enterprise';
/** How many people would use it, as buckets. */
export type TeamSize = '1-10' | '11-50' | '51-250' | '251+';
/** Where they'd run it: hosted for them, on premise, either, or bought through a cloud's marketplace. */
export type Hosting = 'hosted' | 'on_premise' | 'either' | 'gcp' | 'aws';
/** Where a request is: new, or marked once the requester was invited or declined. */
export type InterestState = 'new' | 'invited' | 'declined';

/** A request for an invite, as the page sends it. */
export interface InviteRequest {
  tier: InterestTier;
  company: string;
  size: TeamSize;
  hosting: Hosting;
  useCase?: string;
  contact: true;
}

/** A request as the account service keeps it, as the page reads it back. */
export interface InterestRequest extends Omit<InviteRequest, 'contact'> {
  /** The verified email the invite goes to. */
  email: string;
  state: InterestState;
  /** When it was first asked for, and last changed, as RFC 3339 text. */
  requested: string;
  updated: string;
}

/**
 * How the page asks for an invite, which the account service's contract defines: its route for the
 * user's own requests, the choices the form offers, the limits on its texts, and the readers that
 * check a request and the service's answers.
 */
export interface InterestContract {
  /** The route of the signed-in user's own requests: GET lists them, POST sends one. */
  route: string;
  teamSizes: readonly TeamSize[];
  hosting: readonly Hosting[];
  /** The most characters of the company's name, and of what they'd build. */
  maxCompany: number;
  maxUseCase: number;
  /** `value` as a request, trimmed, or why it isn't one, in English. */
  readInviteRequest(value: unknown): InviteRequest | { problem: string };
  /** `value` as a request the service kept, or undefined when it isn't one. */
  readInterestRequest(value: unknown): InterestRequest | undefined;
  /** `value` as the service's list of the user's requests, or undefined when it isn't one. */
  readInterestRequests(value: unknown): { requests: InterestRequest[] } | undefined;
}

/** A plan, as the backend's GetPlan answers it in JSON: enums by name, an int64 as a string, a time in RFC 3339. */
export interface BillingPlan {
  /** The plan's id in the plans table, such as `pro`. */
  plan?: string;
  /** Where it was bought, such as `STRIPE` or `GOOGLE_CLOUD`; absent for the plan every subject has until it buys one. */
  source?: string;
  /** `ACTIVE`, `SUSPENDED` or `CANCELLED`. */
  state?: string;
  /** When the period paid for ends, for a plan that bills by period. */
  periodEnd?: string;
  /** Whether the plan ends then, rather than renewing. */
  endsAtPeriodEnd?: boolean;
  limits?: Record<string, string>;
}

/** A price on sale through Stripe, as the billing service answers it. */
export interface BillingOffer {
  price: string;
  /** The plan it buys in author. */
  plan: string;
  /** What it costs, in the currency's smallest unit, such as cents. */
  amount: number;
  /** The ISO currency code, in lower case. */
  currency: string;
  /** How often it bills, such as every 1 month. */
  interval: string;
  interval_count: number;
  /** Whether `amount` includes tax, from the account service, which reads it from Stripe. */
  taxInclusive?: boolean;
  /** The currencies it's sold in, its default first, from the account service. */
  currencies?: string[];
  /** What the plan allows, as its Stripe Product sets it, from the account service: storage in bytes. */
  storageBytes?: number;
  /** The dagboards it keeps, or null for no limit. */
  dagboards?: number | null;
  /** The managed AI's credits a month. */
  aiCreditsMonth?: number;
}

/**
 * A credit pack on sale through Stripe, as the account service answers it: whole credits,
 * bought once, which expire some months after the purchase, 12 unless its Stripe Product says
 * otherwise. The plan's monthly credits are spent first, then the packs',
 * soonest-expiring first.
 */
export interface CreditPack {
  price: string;
  /** The credits it adds, in the credits the assistant's panel shows. */
  credits: number;
  /** What it costs, in the currency's smallest unit, such as cents. */
  amount: number;
  /** The ISO currency code, in lower case. */
  currency: string;
  /** The months after the purchase that its credits expire. */
  expiryMonths?: number;
  /** Whether `amount` includes tax. */
  taxInclusive?: boolean;
  /** The currencies it's sold in, its default first. */
  currencies?: string[];
}

/** What's on sale: the plans' prices, and the credit packs. */
export interface BillingCatalogue {
  prices: BillingOffer[];
  /** None from a service that sells no packs, or answers no `packs`, as an older one doesn't. */
  packs: CreditPack[];
}

/** Sends a request to the billing service's `path`, with the caller's sign-in. */
export type BillingSend = (path: string, init: { method: 'GET' | 'POST'; body?: string; headers?: Record<string, string> }) => Promise<Response>;

/** The calls for the signed-in subscriber's own plan. */
export interface BillingCalls {
  plan(): Promise<BillingPlan>;
  /** The Subscription's prices on sale, in `currency` where they're sold in it. */
  prices(currency?: string): Promise<BillingOffer[]>;
  /** The Subscription's prices and the credit packs on sale, in one call, in `currency` where they're sold in it. */
  catalogue(currency?: string): Promise<BillingCatalogue>;
  /**
   * Stripe Checkout's page, where the subscriber pays for `price`, a plan's or a credit pack's, in
   * `currency`, one the price is sold in, or Stripe's choice without it.
   */
  checkout(price: string, currency?: string): Promise<string>;
  /** Stripe's billing portal, where the subscriber changes the card, sees the invoices or cancels. */
  portal(): Promise<string>;
}

/**
 * Billing's calls, which the account service's billing routes answer: `calls(send)` makes them
 * through `send`, which adds the subscriber's sign-in, and `errorStatus` reads the HTTP status of
 * a call's refusal, or undefined for any other failure.
 */
export interface BillingContract {
  calls(send: BillingSend): BillingCalls;
  errorStatus(problem: unknown): number | undefined;
}

/** A page of the paid side's, under the sidebar's layout, which Learn more lists after Docs. */
export interface PaidPage {
  /** Its path from the app's root, with no slash, such as `pricing`. */
  path: string;
  /** Its name and icon in Learn more. */
  title: string;
  icon: string;
  /** What the badge on its right in Learn more says, if anything. */
  badge?: string;
  /** The page, loaded when it first opens. */
  load: () => Promise<{ default: ComponentType }>;
}

/** What the paid side's part of Settings → Account takes: the account service, and the signed-in subscriber it knows. */
export interface AccountPanelProps {
  config: AccountConfig;
  session: Session;
}

/** The paid side's screens, which the app shows in its slots. */
export interface PaidUi {
  /** Its pages. */
  pages: readonly PaidPage[];
  /** Its part of Settings → Account, loaded once the section shows a subscriber, or null for none. */
  accountPanel: (() => Promise<{ default: ComponentType<AccountPanelProps> }>) | null;
  /** What the assistant's panel offers once a subscriber's AI credits run out, before Use your own key. */
  useCreditsOffers: () => AssistantCreditsOffer[];
  /** What the panel says under those offers. */
  CreditsNote: ComponentType;
  /**
   * Its screens' translations, by language, each loaded with the app's catalog of that language,
   * whose entries it adds to. A language the app has no catalog of isn't offered.
   */
  catalogs: Readonly<Record<string, () => Promise<Catalog>>>;
}

/** What the paid side gives the app. */
export interface PaidSlots {
  /**
   * Each paid tier's offer, by its plan id: a tier it doesn't name starts by invitation. This, the
   * marketplaces and the contract of invite requests are the paid screens' own, which take them from
   * the paid side's tables. The app reads none of the three, so a paid side needn't give them.
   */
  offers?: Record<string, OfferKind>;
  /** The marketplaces that sell the paid tiers, in the order the pages list them. */
  marketplaces?: readonly Marketplace[];
  /** The rate card of managed AI credits, which the shell's `rateCard` slot takes: the models each plan offers. */
  rateCard: CreditsCard;
  /** The plans' titles, by plan id, which the shell's `planTitles` slot takes. */
  planTitles: Readonly<Record<string, string>>;
  /** How the page asks for an invite to a tier at `invite`, or null where it can't: it then offers no request. */
  interest?: InterestContract | null;
  /** Billing's calls, for the subscriber's plan, which Your data reads, or null where there are none. */
  billing: BillingContract | null;
  /** The paid side's screens, or null where there are none: the app then has no page, part or offer of the paid side's. */
  ui: PaidUi | null;
}

/** A paid page's item in Learn more, which follows the language as the page's own words do. */
export function learnMorePage(page: PaidPage): { title: string; icon: string; to: string; badge?: string } {
  return {
    get title() {
      return page.title;
    },
    icon: page.icon,
    to: `/${page.path}`,
    get badge() {
      return page.badge;
    },
  };
}

/**
 * The icons that the paid build's screens draw and the app's own code doesn't name. The app draws
 * icons offline, from the subset of those its code names (vite/icon-subset.ts), so naming them here
 * keeps them in it for the paid build.
 */
export const PAID_ICONS = ['tabler:briefcase'] as const;
