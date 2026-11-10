// The free build's `#paid`: every paid tier starts by invitation, and no marketplace sells one. A
// build whose tree has the paid side takes that side's module in its place (vite/paid.ts).
import type { PaidSlots } from './paid-slots.ts';

export const PAID: PaidSlots = { offers: {}, marketplaces: [] };
