// Request an invite on the Pro & Enterprise page's Pro and Enterprise tiers,
// while the paid side's offers have them at `invite`, where the build offers sign-in. Someone not
// signed in gets Sign in to request an invite, which opens Settings → Account, so the page loads no
// Firebase for them. A remembered session loads the lazy sign-in module, then the user's requests
// (interest.ts): Request an invite opens a short form, and once it's sent the tier says when it was
// requested and where the invite goes, with Change your request.
import { Button, Checkbox, Group, Modal, NativeSelect, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { formatsOr, localeTimeZone, t } from '@microquant/model/core/i18n/locale';
import { useBusyFocus } from '@microquant/ui-core/core/hooks/useBusyFocus.ts';
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { PAID } from '#paid';
import { useEffect, useState } from 'react';
import type { Hosting, InterestContract, InterestRequest, InterestTier, TeamSize } from '../paid-slots.ts';
import { loadAccountAuth } from './access.ts';
import { useRememberedSignIn } from './AccountSettings.tsx';
import { ACCOUNT, type AccountConfig } from './config.ts';
import { interestRequests, requestInvite } from './interest.ts';
import { AccountServiceError } from './service.ts';
import type { Session } from './types.ts';

/** How many people would use it, as the form offers each bucket, in the chosen language. */
const sizeTexts = (): Readonly<Record<TeamSize, string>> => ({
  '1-10': t('{from} to {to} people', { from: 1, to: 10 }),
  '11-50': t('{from} to {to} people', { from: 11, to: 50 }),
  '51-250': t('{from} to {to} people', { from: 51, to: 250 }),
  '251+': t('More than {count} people', { count: 250 }),
});

/** Where it would run, as the form offers each choice, in the chosen language. */
const hostingTexts = (): Readonly<Record<Hosting, string>> => ({
  hosted: t('Hosted for us, as a service'),
  on_premise: t('On our own servers'),
  either: t('Either, we’re not sure yet'),
  gcp: t('Bought through Google Cloud Marketplace'),
  aws: t('Bought through AWS Marketplace'),
});

/** Each tier's name, as the Pro & Enterprise page names it. */
const TIER_NAMES: Readonly<Record<InterestTier, string>> = { pro: 'Pro', enterprise: 'Enterprise' };

const tierName = (tier: InterestTier) => TIER_NAMES[tier];

// The day in the user's time zone, as the app's other dates are
const day = (time: string) =>
  new Date(time).toLocaleDateString(formatsOr('en-GB'), { day: 'numeric', month: 'long', year: 'numeric', timeZone: localeTimeZone() });

/** What the tier says of the user's request, by its state. Staff's decline reads as a request still in hand. */
export function requestedText({ state, requested, email }: InterestRequest): string {
  if (state === 'invited') return t('Your invite went to {email}.', { email });
  if (state === 'declined') return t('Requested on {day}. We’ll be in touch at {email}.', { day: day(requested), email });
  return t('Requested on {day}. We’ll email {email} when your invite is ready.', { day: day(requested), email });
}

/**
 * What's wrong with the form's fields, in the chosen language, or undefined where they'd make a
 * request, within the contract's limits. The contract's readInviteRequest checks them too, with
 * English messages for the account service's responses.
 */
export function formProblem(
  { company, useCase, contact }: { company: string; useCase: string; contact: boolean },
  { maxCompany, maxUseCase }: Pick<InterestContract, 'maxCompany' | 'maxUseCase'>,
): string | undefined {
  const name = company.trim();
  if (name === '' || name.length > maxCompany) return t('Name the company or team, in at most {count} characters', { count: maxCompany });
  if (useCase.trim().length > maxUseCase) return t('What you’d build is at most {count} characters', { count: maxUseCase });
  if (!contact) return t('Agree to be contacted about your invite');
  return undefined;
}

/** Why a request or a read failed, as the tier says it. */
const failureOf = (error: unknown) =>
  error instanceof AccountServiceError ? error.message : t('Our servers couldn’t be reached: check your connection and try again.');

function TierRequestFor({ contract, config, tier }: { contract: InterestContract; config: AccountConfig; tier: InterestTier }) {
  const remembered = useRememberedSignIn();
  const [session, setSession] = useState<Session | null>();

  useEffect(() => {
    if (!remembered) {
      setSession(null);
      return;
    }
    let live = true;
    loadAccountAuth(config)
      .then((auth) => auth.current())
      .then((got) => live && setSession(got))
      .catch(() => live && setSession(null));
    return () => {
      live = false;
    };
  }, [remembered, config]);

  if (session === undefined) {
    return (
      <Text size="sm" c="dimmed">
        {t('Checking sign-in…')}
      </Text>
    );
  }
  if (session === null || !session.verified) {
    return (
      <Stack gap={6} align="flex-start">
        {session !== null && (
          <Text size="xs" c="dimmed">
            {t('Verify {email} to request an invite.', { email: session.email })}
          </Text>
        )}
        <Button size="xs" onClick={() => openSettings('account')} data-testid="tier-request-sign-in">
          {session === null ? t('Sign in to request an invite') : t('Open your account')}
        </Button>
      </Stack>
    );
  }
  return <RequestPanel contract={contract} config={config} session={session} tier={tier} />;
}

function RequestPanel({ contract, config, session, tier }: { contract: InterestContract; config: AccountConfig; session: Session; tier: InterestTier }) {
  const [requests, setRequests] = useState<InterestRequest[]>();
  const [error, setError] = useState<string>();
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    let live = true;
    interestRequests(contract, config, session)
      .then((got) => live && setRequests(got))
      .catch((failure: unknown) => {
        if (!live) return;
        setError(failureOf(failure));
        setRequests([]);
      });
    return () => {
      live = false;
    };
  }, [contract, config, session]);

  if (requests === undefined) {
    return (
      <Text size="sm" c="dimmed">
        {t('Checking your requests…')}
      </Text>
    );
  }
  const mine = requests.find((one) => one.tier === tier);
  return (
    <Stack gap={6} align="flex-start">
      {mine !== undefined && (
        <Text size="xs" c="dimmed" data-testid="tier-requested">
          {requestedText(mine)}
        </Text>
      )}
      {error !== undefined && (
        <Text size="xs" c="red" role="alert">
          {error}
        </Text>
      )}
      <Button size="xs" variant={mine === undefined ? 'filled' : 'default'} onClick={() => setOpened(true)} data-testid="tier-request">
        {mine === undefined ? t('Request an invite') : t('Change your request')}
      </Button>
      <RequestForm
        opened={opened}
        onClose={() => setOpened(false)}
        contract={contract}
        config={config}
        session={session}
        tier={tier}
        before={mine}
        onSent={(kept) => {
          setRequests([...requests.filter((one) => one.tier !== kept.tier), kept]);
          setError(undefined);
          setOpened(false);
        }}
      />
    </Stack>
  );
}

interface RequestFormProps {
  opened: boolean;
  onClose: () => void;
  contract: InterestContract;
  config: AccountConfig;
  session: Session;
  tier: InterestTier;
  /** The request the user made before, which the form starts from. */
  before?: InterestRequest;
  onSent: (kept: InterestRequest) => void;
}

/** The request's form, in a modal: the company, the team's size, where it would run, what they'd build and the consent. */
function RequestForm({ opened, onClose, contract, config, session, tier, before, onSent }: RequestFormProps) {
  const [company, setCompany] = useState(before?.company ?? '');
  const [size, setSize] = useState<TeamSize>(before?.size ?? contract.teamSizes[0]!);
  const [hosting, setHosting] = useState<Hosting>(before?.hosting ?? 'hosted');
  const [useCase, setUseCase] = useState(before?.useCase ?? '');
  const [contact, setContact] = useState(before !== undefined);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Where the request fails, the form stays to say why, and Send request takes back the focus
  const sendRef = useBusyFocus(busy);

  // Each time it opens, the form starts from the request kept, as the service trimmed it
  useEffect(() => {
    if (!opened) return;
    setCompany(before?.company ?? '');
    setSize(before?.size ?? contract.teamSizes[0]!);
    setHosting(before?.hosting ?? 'hosted');
    setUseCase(before?.useCase ?? '');
    setContact(before !== undefined);
    setProblem(undefined);
  }, [opened, before, contract]);

  const send = async () => {
    const request = contract.readInviteRequest({ tier, company, size, hosting, useCase, contact });
    if ('problem' in request) {
      setProblem(formProblem({ company, useCase, contact }, contract) ?? request.problem);
      return;
    }
    setBusy(true);
    setProblem(undefined);
    try {
      onSent(await requestInvite(contract, config, session, request));
    } catch (error) {
      setProblem(failureOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('Request an invite to {tier}', { tier: tierName(tier) })} centered>
      <Stack gap="sm" data-testid="tier-request-form">
        <Text size="sm" c="dimmed">
          {t('{tier} starts by invitation. Tell us a little about your team, and we’ll email {email} when your invite is ready.', {
            tier: tierName(tier),
            email: session.email,
          })}
        </Text>
        <TextInput label={t('Company or team')} autoComplete="organization" required maxLength={contract.maxCompany} value={company} onChange={(event) => setCompany(event.currentTarget.value)} />
        <NativeSelect
          label={t('How many people would use it')}
          value={size}
          onChange={(event) => setSize(event.currentTarget.value as TeamSize)}
          data={contract.teamSizes.map((value) => ({ value, label: sizeTexts()[value] }))}
        />
        <NativeSelect
          label={t('Where it would run')}
          value={hosting}
          onChange={(event) => setHosting(event.currentTarget.value as Hosting)}
          data={contract.hosting.map((value) => ({ value, label: hostingTexts()[value] }))}
        />
        <Textarea
          label={t('What you’d build')}
          description={t('Optional')}
          autosize
          minRows={3}
          maxLength={contract.maxUseCase}
          value={useCase}
          onChange={(event) => setUseCase(event.currentTarget.value)}
        />
        <Checkbox label={t('You may email {email} about my invite', { email: session.email })} checked={contact} onChange={(event) => setContact(event.currentTarget.checked)} />
        {problem !== undefined && (
          <Text size="sm" c="red" role="alert">
            {problem}
          </Text>
        )}
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose} disabled={busy}>
            {t('Cancel')}
          </Button>
          <Button ref={sendRef} onClick={() => void send()} loading={busy}>
            {before === undefined ? t('Send request') : t('Update request')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Request an invite to `tier`, where the build offers sign-in and has the paid side's contract for it: nothing otherwise. */
export function TierRequest({ tier }: { tier: InterestTier }) {
  return ACCOUNT === null || PAID.interest === null ? null : <TierRequestFor contract={PAID.interest} config={ACCOUNT} tier={tier} />;
}
