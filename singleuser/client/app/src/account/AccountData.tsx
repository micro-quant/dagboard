// Your data, in Settings → Account: Export, which saves everything the account
// service's services keep for the subscriber as a JSON file, and Delete account. Deletion says what
// it ends, deletes and keeps: it keeps only what the law asks
// for, the record of the terms accepted, and when, and the Stripe customer with its invoices and
// payments, unlinked, and doesn't touch the workspace in this browser, though it deletes the files
// kept in the account. With a subscription in use, it says the subscription ends at once
// with no refund, and links the billing portal, before it asks for the email to confirm. It also
// takes a recent sign-in, as the service and Firebase do; once the service has deleted the data,
// Firebase deletes the sign-in, and the section signs out.
import { Alert, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { formatList, t } from '@microquant/model/core/i18n/locale';
import { BillingError, planStatus, type PlanStatus } from '@microquant/api-core/billing';
import { useBusyFocus } from '@microquant/ui-core/core/hooks/useBusyFocus.ts';
import { useEffect, useState } from 'react';
import { messageOf } from '../errors.ts';
import type { AccountConfig } from './config.ts';
import { deleteAccount, exportAccount, exportFileName, files, type Deleted } from './data.ts';
import { AccountServiceError } from './service.ts';
import { billingFor, stripeNavigation } from './subscribe.ts';
import type { AccountAuth, Session } from './types.ts';

/** Each record's name, as the deletion's answer names it, with its storage, the files kept in the account. */
const records = (): Record<string, string> => ({
  subscriber: t('the plan'),
  credits: t('the AI credits and their use'),
  legal_acceptances: t('the record of the terms accepted'),
  ai_requests: t('the log of recent AI requests'),
  ai_suspensions: t('any suspensions of the managed AI'),
  interest: t('the requests for an invite to Pro or Enterprise'),
  storage: t('the files kept in the account'),
});

/** The records the service keeps by default (its ACCOUNT_SUBSCRIBERS_KEEP), which the dialog says it keeps. */
const KEPT = ['legal_acceptances'];

/** The records named in a sentence, such as "the plan and the AI credits and their use". */
const named = (kinds: string[]) => {
  const names = records();
  return formatList(kinds.map((kind) => names[kind] ?? kind));
};

interface AccountDataProps {
  config: AccountConfig;
  session: Session;
  /** The lazy sign-in module's Firebase Auth, which deletes the sign-in last. */
  auth: () => Promise<AccountAuth>;
  /** Called once the account is gone, or when the subscriber must sign in again to delete it. */
  onSignedOut: (notice: string) => void;
}

/** Export and Delete account, for the signed-in subscriber. */
export function AccountData({ config, session, auth, onSignedOut }: AccountDataProps) {
  const [busy, setBusy] = useState<'export' | 'delete' | 'portal'>();
  // Its buttons, which the browser takes the focus from while they're busy
  const busyRef = useBusyFocus<HTMLDivElement>(busy !== undefined);
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [confirm, setConfirm] = useState('');
  // The subscription deletion ends: one bought through Stripe that hasn't ended, null for none, or
  // undefined while the plan isn't known
  const [subscription, setSubscription] = useState<PlanStatus | null>();

  useEffect(() => {
    if (!confirming) return;
    let live = true;
    billingFor(config, session)
      .plan()
      .then(
        (plan) => {
          const status = planStatus(plan);
          if (live) setSubscription(status.stripe && status.state !== 'Ended' ? status : null);
        },
        (problem: unknown) => {
          // A service with no billing has no subscription to end; otherwise the dialog says what happens to one
          if (live) setSubscription(problem instanceof BillingError && problem.status === 404 ? null : undefined);
        },
      );
    return () => {
      live = false;
    };
  }, [confirming, config, session]);

  const save = async () => {
    setBusy('export');
    setError(undefined);
    try {
      files.save(exportFileName(), await exportAccount(config, session));
    } catch (problem) {
      setError(messageOf(problem));
    } finally {
      setBusy(undefined);
    }
  };

  const portal = async () => {
    setBusy('portal');
    setError(undefined);
    try {
      stripeNavigation.assign(await billingFor(config, session).portal());
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(undefined);
    }
  };

  const remove = async () => {
    setBusy('delete');
    setError(undefined);
    let deleted: Deleted;
    try {
      deleted = await deleteAccount(config, session, confirm);
    } catch (problem) {
      setBusy(undefined);
      if (problem instanceof AccountServiceError && problem.code === 'RECENT_SIGN_IN') {
        // A sign-in in the last few minutes deletes it: sign out, so that the subscriber signs in again
        await (await auth()).signOut().catch(() => undefined);
        onSignedOut(t('Sign in again, then delete the account within five minutes.'));
        return;
      }
      setError(messageOf(problem));
      return;
    }
    const kept = deleted.kept.length === 0 ? '' : ` ${t('Kept: {records}.', { records: named(deleted.kept) })}`;
    const firebase = await auth();
    try {
      await firebase.deleteAccount();
      onSignedOut(`${t('Account deleted.')}${kept}`);
    } catch {
      // The data is gone; the sign-in stays until a second deletion, which finds no data left
      await firebase.signOut().catch(() => undefined);
      onSignedOut(`${t('Account data deleted, but not the sign-in. Sign in again and delete the account to remove it.')}${kept}`);
    }
  };

  return (
    <Stack ref={busyRef} gap="xs" align="flex-start" data-testid="account-data">
      <Text size="sm" fw={500}>
        {t('Account data')}
      </Text>
      <Text size="xs" c="dimmed">
        {t(
          'Export downloads the account’s records as JSON: the plan, AI credits and their use, accepted terms, recent AI requests, suspensions of the managed AI, and purchases.',
        )}
      </Text>
      <Group gap="xs">
        <Button size="xs" variant="default" loading={busy === 'export'} disabled={busy === 'delete' || busy === 'portal'} onClick={() => void save()} data-testid="account-export">
          {t('Export data')}
        </Button>
        {!confirming && (
          <Button size="xs" variant="default" color="red" disabled={busy !== undefined} onClick={() => setConfirming(true)} data-testid="account-delete">
            {t('Delete account')}
          </Button>
        )}
      </Group>
      {confirming && (
        <Stack gap="xs" align="flex-start" data-testid="account-delete-confirm">
          {subscription ? (
            <Stack gap={4} align="flex-start" data-testid="account-delete-subscription">
              <Text size="xs">
                {t('The {plan} subscription ends at once, with no refund for the rest of its period. To cancel or withdraw first, open the billing portal.', {
                  plan: subscription.name,
                })}
              </Text>
              <Button size="xs" variant="default" loading={busy === 'portal'} disabled={busy === 'delete'} onClick={() => void portal()} data-testid="account-delete-portal">
                {t('Open billing portal')}
              </Button>
            </Stack>
          ) : (
            subscription === undefined && (
              <Text size="xs" data-testid="account-delete-subscription">
                {t('A subscription ends at once, with no refund for the rest of its period. To cancel or withdraw first, use Manage billing.')}
              </Text>
            )
          )}
          <Text size="xs">{t('Unused AI credits are lost, including bought ones.')}</Text>
          <Text size="xs">
            {t('Deletes {records} from dagboard.ai’s servers, then the sign-in.', {
              records: named(Object.keys(records()).filter((record) => !KEPT.includes(record))),
            })}
          </Text>
          <Text size="xs" c="dimmed" data-testid="account-delete-untouched">
            {t(
              'Kept, as the law requires: {records}, and when, and the customer record at Stripe, the payment provider, with its invoices and payments, unlinked from the account. The workspace in this browser isn’t touched.',
              { records: named(KEPT) },
            )}
          </Text>
          <TextInput
            size="xs"
            label={t('Type {email} to confirm', { email: session.email })}
            value={confirm}
            onChange={(event) => setConfirm(event.currentTarget.value)}
            autoComplete="off"
            data-testid="account-delete-email"
          />
          <Group gap="xs">
            <Button
              size="xs"
              color="red"
              loading={busy === 'delete'}
              disabled={busy === 'portal' || confirm.trim().toLowerCase() !== session.email.toLowerCase()}
              onClick={() => void remove()}
              data-testid="account-delete-now"
            >
              {t('Delete account')}
            </Button>
            <Button size="xs" variant="default" disabled={busy === 'delete' || busy === 'portal'} onClick={() => setConfirming(false)}>
              {t('Cancel')}
            </Button>
          </Group>
        </Stack>
      )}
      {error !== undefined && (
        <Alert color="red" variant="light" data-testid="account-data-error">
          {error}
        </Alert>
      )}
    </Stack>
  );
}
