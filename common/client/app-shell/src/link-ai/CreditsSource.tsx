// The AI credits' source in the form, and the plan's title it says.
import type { ReactNode } from 'react';
import { Anchor, Box } from '@mantine/core';
import type { AssistantCredits } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { creditsText } from '@microquant/ui-core/core/ai-assistant/credits/credits.ts';
import { useShellSlotsIfAny } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { creditsUsable } from './ai-linked.ts';
import { Source } from './Source.tsx';

/** The credits' card: the plan and the balance, or what they need, with a way to the account. */
export function CreditsSource({ credits, checked, onAccount }: { credits: AssistantCredits | null | undefined; checked: boolean; onAccount: () => void }) {
  const { rateCard, planTitles = {} } = useShellSlotsIfAny();
  // "Pro", the plan's title as the edition names it, or its id
  const planTitle = (plan: string) => (Object.hasOwn(planTitles, plan) ? planTitles[plan]! : plan);
  const usable = credits != null && creditsUsable(credits, rateCard);
  const account = (label: string) => (
    <Anchor component="button" type="button" size="sm" onClick={onAccount}>
      {label}
    </Anchor>
  );
  let line: ReactNode = t('Billed to the dagboard.ai plan.');
  let link: ReactNode = null;
  if (credits === null) {
    line = t('Needs a dagboard.ai account and plan.');
    link = account(t('Sign in'));
  } else if (credits !== undefined && !usable) {
    line = t('The {plan} plan has no AI credits.', { plan: planTitle(credits.plan) });
    link = account(t('Subscribe'));
  } else if (credits !== undefined) {
    line = credits.unlimited
      ? t('{plan} plan · Unlimited', { plan: planTitle(credits.plan) })
      : t('{plan} plan · {credits} left', { plan: planTitle(credits.plan), credits: creditsText(Math.max(credits.balance, 0)) });
    link = credits.unlimited ? null : account(t('Buy credits'));
  }
  return (
    <Source value="credits" title={t('AI credits')} line={line} checked={checked} disabled={!usable}>
      {link && <Box mt={6} pl={{ base: 0, xs: 32 }}>{link}</Box>}
    </Source>
  );
}
