// The free build's `#paid`: every paid tier starts by invitation, no marketplace sells one, no plan
// offers a model for AI credits, a plan is named by its id, no invite can be asked for, and nothing can be bought. A build
// whose tree has the paid side takes that side's module in its place (vite/paid.ts).
import { NO_CARD } from '@microquant/contracts/credits';
import type { PaidSlots } from './paid-slots.ts';

export const PAID: PaidSlots = { offers: {}, marketplaces: [], rateCard: NO_CARD, planTitles: {}, interest: null, billing: null };
