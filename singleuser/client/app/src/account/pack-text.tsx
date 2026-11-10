// What a page says of credit packs, and the documents a checkout links: the
// assistant's panel offers the packs as the Settings → Account and Pro & Enterprise pages do
// (Billing.tsx), so this is kept apart, light, for the panel, which loads with the app, while the
// pages' billing loads only when one opens.
import { Anchor } from '@mantine/core';
import { formatList, t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { creditsText } from '@microquant/ui-core/core/ai-assistant/credits/credits.ts';
import { Link } from '@tanstack/react-router';
import { Fragment } from 'react';
import { legalPage, type LegalDocument } from '../legal.ts';
import type { BillingPlan, CreditPack } from '../paid-slots.ts';
import { planStatus, priceText } from './billing-text.ts';

/** Whether `plan` is one bought and in use, beside which credit packs sell: the free plan has no AI credits to add to. */
export const inUse = (plan: BillingPlan) => {
  const status = planStatus(plan);
  return status.state === 'Active' && !status.subscribe;
};

/** The links to the documents a checkout names, as the chosen language lists them, each in a new tab, so the subscriber keeps their place. */
export function DocumentLinks({ documents }: { documents: LegalDocument[] }) {
  // The list, with a marker for each link
  const parts = formatList(documents.map((_, index) => `\uE000${index}\uE000`)).split(/\uE000(\d+)\uE000/);
  return (
    <>
      {parts.map((part, index) => {
        const doc = index % 2 === 1 ? documents[Number(part)]! : undefined;
        return doc === undefined ? (
          part
        ) : (
          <Fragment key={doc.path}>
            <Anchor component={Link} to={legalPage(doc.path)} reloadDocument target="_blank" rel="noopener" inherit>
              {doc.title}
            </Anchor>
          </Fragment>
        );
      })}
    </>
  );
}

/** A pack's Buy, such as "Buy 500 credits, €7.00 incl. VAT": its credits and its price, as the account service sells it. */
export function packLabel(pack: CreditPack): string {
  return t('Buy {credits}, {price}', { credits: creditsText(pack.credits), price: priceText(pack) });
}

/** When a pack's credits expire, such as "Expires 12 months after purchase", where the service says. */
export function packExpiryText({ expiryMonths }: CreditPack): string | undefined {
  return expiryMonths === undefined
    ? undefined
    : t('{months, plural, =1 {Expires # month after purchase} other {Expires # months after purchase}}', { months: expiryMonths });
}

/** When the packs' credits expire, in a sentence: one for all, or each pack's where they differ. */
export function packsExpiryText(packs: CreditPack[]): string | undefined {
  const months = new Set(packs.map((pack) => pack.expiryMonths));
  if (months.size === 0 || months.has(undefined)) return undefined;
  if (months.size === 1) {
    return t('{months, plural, =1 {Packs expire # month after purchase.} other {Packs expire # months after purchase.}}', { months: packs[0]!.expiryMonths! });
  }
  return packs.map((pack) => t('{credits}: {expiry}.', { credits: creditsText(pack.credits), expiry: packExpiryText(pack)! })).join(' ');
}

/** What buying a pack agrees to, and how it's paid, before paying. */
export function PackTerms({ documents }: { documents: LegalDocument[] }) {
  return (
    <>
      {tNodes('By buying, you agree to the {documents}. You pay by card on Stripe’s page, which shows the price with tax.', {
        documents: <DocumentLinks documents={documents} />,
      })}
    </>
  );
}
