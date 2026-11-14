// The free build's `#paid`: no plan offers a model for AI credits, a plan is named by its id,
// nothing can be bought, and there are no paid screens. A build whose tree has the paid side takes
// that side's module in its place (vite/paid.ts), which fills the slots.
import { NO_CARD } from '@microquant/contracts/credits';
import type { PaidSlots } from './paid-slots.ts';

export const PAID: PaidSlots = { rateCard: NO_CARD, planTitles: {}, billing: null, ui: null };
