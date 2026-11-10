// The paid side's tables as the release under test has them: build/release.ts takes the paid
// side's `#paid` module where the tree has it, and the free build's otherwise (vite/paid.ts), so a
// test of what they give reads the same module.
import { pathToFileURL } from 'node:url';
import type { PaidSlots } from '../src/paid-slots.ts';
import { paidModule } from '../vite/paid.ts';

/** What the release's `#paid` gives. */
export async function releasePaid(): Promise<PaidSlots> {
  const paid = paidModule();
  const module = (await import(paid === null ? '../src/paid.ts' : pathToFileURL(paid).href)) as { PAID: PaidSlots };
  return module.PAID;
}
