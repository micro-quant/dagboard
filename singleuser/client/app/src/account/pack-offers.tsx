// The credit packs that the assistant's panel offers once a subscriber's AI credits run out,
// as the account service sells them, in the buyer's currency, with when they expire, beside a
// bigger plan, where the build offers subscribing. Only for a subscriber whose questions the
// credits answer, with a plan in use, as beside the plan in Billing.tsx, in its words
// (pack-text.tsx): none on the user's own key, where nothing is charged, and nothing is asked for
// them then. Buy opens Stripe Checkout, which comes back to the Pro & Enterprise page, where the
// credits show once the account service has added them.
import { Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useAiLinked } from '@microquant/app-shell/link-ai.tsx';
import type { AssistantCreditsOffer } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { notifyError } from '@microquant/ui-kit/core/utils/notification-utils.tsx';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { messageOf } from '../errors.ts';
import type { CreditPack } from '../paid-slots.ts';
import { loadAccountAuth } from './access.ts';
import { buyerCurrency } from './billing-text.ts';
import { inUse, packLabel, packsExpiryText, PackTerms } from './pack-text.tsx';
import { BILLING, billingFor, buyPack } from './subscribe.ts';
import type { Session } from './types.ts';

type Billing = NonNullable<typeof BILLING>;

/** The query of the packs on sale, kept a minute. */
const PACKS_KEY = ['account', 'credit-packs'];

/** The signed-in subscriber, whose email is verified, or null. */
async function verifiedSession(billing: Billing): Promise<Session | null> {
  const session = await (await loadAccountAuth(billing.config)).current();
  return session?.verified ? session : null;
}

/** Opens Checkout for `pack`, in the currency its price was answered in, or says why it can't. */
async function buy(billing: Billing, pack: CreditPack): Promise<void> {
  try {
    const session = await verifiedSession(billing);
    if (session === null) throw new Error(t('Sign in again to buy credits.'));
    await buyPack(billing.config, session, pack.price, pack.currency);
  } catch (problem) {
    notifyError(messageOf(problem));
  }
}

/** The packs on sale, while the subscriber's questions are charged to their credits and their plan is in use, or none. */
function useCreditPacks(): CreditPack[] {
  const linked = useAiLinked();
  const onCredits = BILLING !== null && linked?.linked === true && linked.way === 'credits';
  const { data } = useQuery({
    queryKey: PACKS_KEY,
    enabled: onCredits,
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const session = await verifiedSession(BILLING!);
      if (session === null) return [];
      const billing = billingFor(BILLING!.config, session);
      const [plan, { packs }] = await Promise.all([billing.plan(), billing.catalogue(buyerCurrency())]);
      return inUse(plan) ? packs : [];
    },
  });
  return onCredits && data !== undefined ? data : NONE;
}

const NONE: CreditPack[] = [];

/** Buy for each pack on sale, as the panel offers them once the credits run out. */
export function usePackOffers(): AssistantCreditsOffer[] {
  const packs = useCreditPacks();
  return useMemo(() => packs.map((pack) => ({ label: packLabel(pack), onClick: () => void buy(BILLING!, pack) })), [packs]);
}

/** When the packs expire, and what buying one agrees to, under the panel's offers, while it offers packs. */
export function PackTermsNote() {
  const packs = useCreditPacks();
  if (packs.length === 0 || BILLING === null) return null;
  const expiry = packsExpiryText(packs);
  return (
    <Text size="xs" c="dimmed" data-testid="assistant-pack-terms">
      {expiry !== undefined && `${expiry} `}
      <PackTerms documents={BILLING.documents} />
    </Text>
  );
}
