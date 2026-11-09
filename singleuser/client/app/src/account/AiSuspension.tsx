// The suspension of the subscriber's managed AI, in Settings → Account: while staff
// keep it suspended, for abuse of it, the statement of reasons they gave, which the account
// service's GET /v1/ai/credits answers, as Art. 17 of the Digital Services Act asks: what's
// restricted and for how long, why, the facts relied on, whether automated means were used, the law
// or the term relied on, and how to appeal. The assistant's refusal points here. Nothing shows
// while it isn't suspended, where the service has no managed AI, or when it can't be asked.
import { Alert, Stack, Text } from '@mantine/core';
import { formatsOr, t } from '@microquant/model/core/i18n/locale';
import { MANAGED_CREDITS_PATH, readManagedSuspension, type ManagedSuspension, type SuspensionGround } from '@microquant/contracts/managed-ai';
import { useEffect, useState } from 'react';
import type { AccountConfig } from './config.ts';
import { accountFetch } from './service.ts';
import type { Session } from './types.ts';

/** What each ground is, in the statement's words. */
const groundName = (ground: SuspensionGround): string => (ground === 'LAW' ? t('The law') : t('The terms or acceptable use policy'));

/** The suspension of the subscriber's managed AI, or null while there's none or it can't be read. */
async function aiSuspension(config: AccountConfig, session: Session, get: typeof fetch = fetch): Promise<ManagedSuspension | null> {
  const answer = await accountFetch(config, session, MANAGED_CREDITS_PATH, {}, get);
  if (!answer.ok) return null;
  const body = (await answer.json().catch(() => undefined)) as { suspension?: unknown } | undefined;
  if (body?.suspension === undefined) return null;
  try {
    return readManagedSuspension(body.suspension);
  } catch {
    // suspended, with a statement the app can't read
    return {};
  }
}

const day = (time: string) => new Date(time).toLocaleDateString(formatsOr('en-GB'), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

interface AiSuspensionNoticeProps {
  config: AccountConfig;
  session: Session;
}

/** The statement of reasons, while the subscriber's managed AI is suspended. */
export function AiSuspensionNotice({ config, session }: AiSuspensionNoticeProps) {
  const [suspension, setSuspension] = useState<ManagedSuspension | null>(null);

  useEffect(() => {
    let live = true;
    aiSuspension(config, session).then(
      (found) => live && setSuspension(found),
      () => undefined,
    );
    return () => {
      live = false;
    };
    // Once, for this subscriber
  }, [config, session]);

  if (suspension === null) return null;
  const { since, statement } = suspension;
  return (
    <Alert color="yellow" variant="light" title={t('AI credits suspended')} data-testid="account-ai-suspension">
      <Stack gap={6}>
        <Text size="xs">
          {since === undefined
            ? t('The assistant can’t use AI credits until the suspension is lifted. Your own AI key still works, and nothing else in the account changes.')
            : t('Since {date}, the assistant can’t use AI credits until the suspension is lifted. Your own AI key still works, and nothing else in the account changes.', {
                date: day(since),
              })}
        </Text>
        {statement === undefined ? (
          <Text size="xs">{t('Contact support to find out why.')}</Text>
        ) : (
          <>
            <Text size="xs" data-testid="account-ai-suspension-why">
              <b>{t('Why:')}</b> {statement.explanation}
            </Text>
            <Text size="xs">
              <b>{t('Facts relied on:')}</b> {statement.facts}
            </Text>
            <Text size="xs">
              <b>{t('{ground}:', { ground: groundName(statement.ground) })}</b> {statement.reference}
            </Text>
            <Text size="xs">
              {statement.automated
                ? t('Automated means were used to detect this, or to decide on it.')
                : t('No automated means were used to detect this, or to decide on it.')}
            </Text>
            <Text size="xs" data-testid="account-ai-suspension-appeal">
              <b>{t('How to appeal:')}</b> {statement.redress}
            </Text>
          </>
        )}
      </Stack>
    </Alert>
  );
}
