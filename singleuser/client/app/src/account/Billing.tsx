// The subscriber's plan and Subscribe, which Settings → Account and the Pro &
// Enterprise page show where the build offers subscribing (subscribe.ts):
// - the plan, its state and when it renews or ends, as author has it;
// - Manage billing, which opens Stripe's billing portal, to change the card, see the invoices or
//   cancel, for a plan bought through Stripe;
// - Subscribe, for a subscriber with no plan bought, or one that ended: a card for each plan on
//   sale, with its price in the buyer's currency, marked "incl. VAT" or "+ tax" as the account
//   service says, its storage and its AI credits a month, all as Stripe's catalogue has them,
// and before paying, links to the terms, the privacy policy, and cancellation and
//   withdrawal. It opens Stripe Checkout, whose page shows the price with tax and takes the card,
//   and which sends the subscriber back to the app. On Free, the user's own AI key stays free and
//   unlimited.
// - The AI credits' wallet: the monthly credits left and when they reset, each pack's credits left
//   and when they expire, and the order they're used in; and for a plan in use, each
//   credit pack on sale, with its price and expiry, and the documents before paying. Buy
//   opens Stripe Checkout too.
// While billing is off, with nothing on sale, the account service answers 404, and none of this shows.
// Back from Checkout, the plan shows once author has it, and a pack's credits once the account
// service has added them, which the assistant then reads again: the panel asks again for a short
// while.
import { Alert, Badge, Button, Group, List, Paper, Stack, Text } from '@mantine/core';
import type { AssistantCredits } from '@microquant/api-core';
import { numberFormat, t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { formatCredits } from '@microquant/ui-core/core/ai-assistant/credits/credits.ts';
import { useBusyFocus } from '@microquant/ui-core/core/hooks/useBusyFocus.ts';
import { useEffect, useState } from 'react';
import { messageOf } from '../errors.ts';
import type { BillingOffer, CreditPack } from '../paid-slots.ts';
import { buyerCurrency, dayText, offerText, planName, planStatus } from './billing-text.ts';
import type { AccountConfig } from './config.ts';
import { useCreditsPolling } from './credits-polling.ts';
import { DocumentLinks, inUse, packExpiryText, packLabel, PackTerms } from './pack-text.tsx';
import { bought, RETURN_POLL, usePlanPolling } from './plan-polling.ts';
import { billingFor, billingOff, buyPack, rememberCheckout, stripeNavigation, type CheckoutUnderWay } from './subscribe.ts';
import type { Session } from './types.ts';
import type { LegalDocument } from '../legal.ts';

export { RETURN_POLL };

const STATE_COLOR = { Active: 'teal', Suspended: 'yellow', Ended: 'gray' } as const;

/** A plan's state, as its badge says it. */
const stateText = (state: keyof typeof STATE_COLOR) => t('{state, select, Suspended {Suspended} Ended {Ended} other {Active}}', { state });

interface PlanPanelProps {
  config: AccountConfig;
  session: Session;
  /** The documents the checkout links before paying. */
  documents: LegalDocument[];
  /** The checkout this is the return from, if any: a plan's waits for the plan, a pack's for its credits. */
  returning?: CheckoutUnderWay;
}

/** The subscriber's plan, with Manage billing or Subscribe, and the AI credits, with the packs beside a plan in use. */
export function PlanPanel({ config, session, documents, returning }: PlanPanelProps) {
  const planReturn = returning?.kind === 'plan';
  const { plan, waiting, off, error, setError } = usePlanPolling(config, session, returning);
  const [busy, setBusy] = useState(false);
  const portalRef = useBusyFocus(busy);
  // The buyer's currency, as the page opened, which the prices are asked in
  const [currency] = useState(() => buyerCurrency());

  const portal = async () => {
    setBusy(true);
    setError(undefined);
    try {
      stripeNavigation.assign(await billingFor(config, session).portal());
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(false);
    }
  };

  if (off) return null;
  const status = plan === undefined ? undefined : planStatus(plan);
  return (
    <Stack gap="xs" align="flex-start" data-testid="billing-plan">
      {waiting && (
        <Text size="sm" c="dimmed" data-testid="billing-waiting">
          {returning ? t('Setting up the subscription…') : t('Checking the plan…')}
        </Text>
      )}
      {status !== undefined && !waiting && (
        <Stack gap={2}>
          <Group gap={8}>
            <Text size="sm" fw={500} data-testid="billing-plan-name">
              {t('Plan: {plan}', { plan: status.name })}
            </Text>
            <Badge size="sm" variant="light" color={STATE_COLOR[status.state]}>
              {stateText(status.state)}
            </Badge>
          </Group>
          {status.period !== undefined && (
            <Text size="xs" c="dimmed" data-testid="billing-period">
              {status.period}
            </Text>
          )}
          {status.state === 'Suspended' && status.stripe && (
            <Text size="xs" c="dimmed">
              {t('Payment failed. Pay the invoice due in the billing portal to use the plan again.')}
            </Text>
          )}
          {planReturn && !bought(plan!) && (
            <Text size="xs" c="dimmed">
              {t('The subscription isn’t shown yet. If you paid, reopen this page in a minute.')}
            </Text>
          )}
          {status.subscribe && (
            <Text size="xs" c="dimmed" data-testid="billing-free-ai">
              {t('Your own AI key is free and unlimited. Managed AI needs a plan or a top-up.')}
            </Text>
          )}
        </Stack>
      )}
      {error !== undefined && (
        <Alert color="red" variant="light" data-testid="billing-error">
          {error}
        </Alert>
      )}
      {status?.stripe && (
        <Button ref={portalRef} size="xs" variant="default" loading={busy} onClick={() => void portal()} data-testid="billing-portal">
          {t('Manage billing')}
        </Button>
      )}
      {status?.subscribe && !waiting && <Subscribe config={config} session={session} documents={documents} currency={currency} />}
      {plan !== undefined && !waiting && (
        <CreditPacks
          config={config} session={session} documents={documents} currency={currency} sell={inUse(plan)}
          returning={returning?.kind === 'pack' ? returning : undefined}
        />
      )}
    </Stack>
  );
}

/** A plan's storage as its card shows it, in the units plans are sold in, of 1,024: 1 GiB is "1 GB". */
function planStorageText(bytes: number): string {
  const [value, unit] = bytes >= 2 ** 30 ? [bytes / 2 ** 30, 'gigabyte'] : [bytes / 2 ** 20, 'megabyte'];
  return numberFormat({ style: 'unit', unit, maximumFractionDigits: 1 }).format(value);
}

/** A plan on sale, as a card: its name, its price with its tax mark, what it allows, and Subscribe. */
function OfferCard({ offer, busy, onSubscribe }: { offer: BillingOffer; busy: string | undefined; onSubscribe: () => void }) {
  const name = planName(offer.plan);
  return (
    <Paper withBorder radius="md" p="sm" w="100%" data-testid="billing-offer" data-plan={offer.plan}>
      <Stack gap={6} align="flex-start">
        <Text size="sm" fw={600}>
          {name}
        </Text>
        <Text size="sm" data-testid="billing-offer-price">
          {offerText(offer)}
        </Text>
        <List size="xs" spacing={2}>
          {offer.storageBytes !== undefined && offer.storageBytes > 0 && (
            <List.Item>{t('{size} of account storage', { size: planStorageText(offer.storageBytes) })}</List.Item>
          )}
          {offer.aiCreditsMonth !== undefined && offer.aiCreditsMonth > 0 && (
            <List.Item>{t('{credits} AI credits a month', { credits: formatCredits(offer.aiCreditsMonth) })}</List.Item>
          )}
        </List>
        <Button size="xs" loading={busy === offer.price} disabled={busy !== undefined} onClick={onSubscribe}>
          {t('Subscribe to {plan}', { plan: name })}
        </Button>
      </Stack>
    </Paper>
  );
}

/** Subscribe: a card for each plan on sale, in the buyer's currency, the documents, and Stripe Checkout. */
function Subscribe({ config, session, documents, currency }: Omit<PlanPanelProps, 'returning'> & { currency: string }) {
  const [offers, setOffers] = useState<BillingOffer[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  // The offers' Subscribe, which the browser takes the focus from while they're busy
  const busyRef = useBusyFocus<HTMLDivElement>(busy !== undefined);

  useEffect(() => {
    let live = true;
    billingFor(config, session)
      .prices(currency)
      .then((got) => live && setOffers(got))
      .catch((problem: unknown) => live && (billingOff(problem) ? setOffers([]) : setError(messageOf(problem))));
    return () => {
      live = false;
    };
  }, [config, session, currency]);

  const checkout = async ({ price, currency: answered }: BillingOffer) => {
    setBusy(price);
    setError(undefined);
    try {
      const page = await billingFor(config, session).checkout(price, answered);
      rememberCheckout();
      stripeNavigation.assign(page);
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(undefined);
    }
  };

  return (
    <Stack ref={busyRef} gap="xs" align="flex-start" data-testid="billing-subscribe">
      {offers !== undefined && offers.length === 0 && (
        <Text size="sm" c="dimmed">
          {t('The subscription isn’t on sale yet.')}
        </Text>
      )}
      {offers !== undefined && offers.length > 0 && (
        <>
          {offers.map((offer) => (
            <OfferCard key={offer.price} offer={offer} busy={busy} onSubscribe={() => void checkout(offer)} />
          ))}
          {offers.some((offer) => (offer.aiCreditsMonth ?? 0) > 0) && (
            <Text size="xs" c="dimmed" data-testid="billing-credits-unit">
              {t('The managed AI charges credits for what each question uses: 100 credits are £1 of AI.')}
            </Text>
          )}
          <Text size="xs" c="dimmed" data-testid="billing-documents">
            {tNodes(
              'By subscribing, you agree to the {documents}. You pay by card on Stripe’s page, which shows the price with tax, and you can cancel any time in the billing portal.',
              { documents: <DocumentLinks documents={documents} /> },
            )}
          </Text>
        </>
      )}
      {error !== undefined && (
        <Alert color="red" variant="light" data-testid="billing-error">
          {error}
        </Alert>
      )}
    </Stack>
  );
}

interface CreditPacksProps extends Omit<PlanPanelProps, 'returning'> {
  /** The buyer's currency, which the packs are asked in. */
  currency: string;
  /** Whether packs are sold beside the plan: a plan in use. */
  sell: boolean;
  /** The return from a pack's checkout, which waits for the banked credits to rise above those before it. */
  returning?: { banked?: number };
}

/**
 * The AI credits' wallet: the monthly credits left and when they reset, each pack's credits left
 * and when they expire, and the order they're used in. None while the credits are unlimited, or
 * there are none.
 */
function Wallet({ credits }: { credits: AssistantCredits }) {
  const banked = Math.max(credits.banked ?? 0, 0);
  const monthly = Math.max(credits.balance - banked, 0);
  const packs = credits.packs?.filter((pack) => pack.credits > 0);
  if (credits.allowance <= 0 && banked <= 0) return null;
  return (
    <Stack gap={2} data-testid="billing-wallet">
      {credits.allowance > 0 && (
        <Text size="xs" data-testid="billing-wallet-monthly">
          {credits.periodEnd === undefined
            ? t('Monthly credits: {credits} left', { credits: formatCredits(monthly) })
            : t('Monthly credits: {credits} left, reset on {day}', { credits: formatCredits(monthly), day: dayText(credits.periodEnd) })}
        </Text>
      )}
      {packs === undefined
        ? banked > 0 && (
            <Text size="xs" data-testid="billing-wallet-pack">
              {t('Packs: {credits} left', { credits: formatCredits(banked) })}
            </Text>
          )
        : packs.map((pack) => (
            <Text key={`${pack.purchased}-${pack.expires}`} size="xs" data-testid="billing-wallet-pack">
              {t('Pack: {credits} left, expires on {day}', { credits: formatCredits(pack.credits), day: dayText(pack.expires) })}
            </Text>
          ))}
      <Text size="xs" c="dimmed" data-testid="billing-wallet-order">
        {t('The assistant uses the monthly credits first, then the packs’, soonest-expiring first.')}
      </Text>
    </Stack>
  );
}

/**
 * The AI credits: the wallet, and beside a plan in use, Buy for each pack on sale, which opens
 * Stripe Checkout. None for a plan whose credits are unlimited. Back from Checkout, it asks again
 * for the credits until the account service has added the pack's, then the assistant reads them
 * again.
 */
function CreditPacks({ config, session, documents, currency, sell, returning }: CreditPacksProps) {
  const [packs, setPacks] = useState<CreditPack[]>();
  const { credits, waiting, late } = useCreditsPolling(config, session, returning);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  // The packs' Buy, which the browser takes the focus from while they're busy
  const busyRef = useBusyFocus<HTMLDivElement>(busy !== undefined);

  useEffect(() => {
    if (!sell) return;
    let live = true;
    billingFor(config, session)
      .catalogue(currency)
      .then((got) => live && setPacks(got.packs))
      .catch((problem: unknown) => live && (billingOff(problem) ? setPacks([]) : setError(messageOf(problem))));
    return () => {
      live = false;
    };
  }, [config, session, currency, sell]);

  const buy = async ({ price, currency: answered }: CreditPack) => {
    setBusy(price);
    setError(undefined);
    try {
      await buyPack(config, session, price, answered);
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(undefined);
    }
  };

  const hasCredits = credits !== undefined && (credits.allowance > 0 || (credits.banked ?? 0) > 0);
  if (credits?.unlimited || (!waiting && !packs?.length && !hasCredits && error === undefined)) return null;
  return (
    <Stack gap="xs" align="flex-start" data-testid="billing-packs">
      <Text size="sm" fw={500}>
        {t('AI credits')}
      </Text>
      {waiting && (
        <Text size="sm" c="dimmed" data-testid="billing-packs-waiting">
          {t('Adding your credits…')}
        </Text>
      )}
      {!waiting && credits !== undefined && <Wallet credits={credits} />}
      {late && (
        <Text size="xs" c="dimmed">
          {t('Your credits aren’t here yet. If you paid, they show shortly: open this page again in a minute.')}
        </Text>
      )}
      {packs !== undefined && packs.length > 0 && (
        <>
          <Group ref={busyRef} gap="xs" align="flex-start">
            {packs.map((pack) => (
              <Stack key={pack.price} gap={2} align="flex-start" data-testid="billing-pack">
                <Button size="xs" variant="default" loading={busy === pack.price} disabled={busy !== undefined} onClick={() => void buy(pack)}>
                  {packLabel(pack)}
                </Button>
                {packExpiryText(pack) !== undefined && (
                  <Text size="xs" c="dimmed" data-testid="billing-pack-expiry">
                    {packExpiryText(pack)}
                  </Text>
                )}
              </Stack>
            ))}
          </Group>
          <Text size="xs" c="dimmed" data-testid="billing-packs-documents">
            <PackTerms documents={documents} />
          </Text>
        </>
      )}
      {error !== undefined && (
        <Alert color="red" variant="light" data-testid="billing-error">
          {error}
        </Alert>
      )}
    </Stack>
  );
}
