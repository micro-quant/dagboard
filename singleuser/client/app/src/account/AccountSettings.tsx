// Settings → Account, the app's section of ui-core's Settings dialog where the build offers
// sign-in: Sign in, with Google or an email and password, whose Forgot password? sends Firebase's
// reset email (password.ts), and Sign out; the paid side's part, where `#paid` gives its screens,
// or where the build offers subscribing, the subscriber's plan, with Subscribe or Manage billing (Billing.tsx);
// the subscriber's storage on our servers, with its archive (Storage.tsx), where their
// workspace can be kept from Your data; the subscriber's data, Export and Delete account
// (AccountData.tsx); and while their managed AI is suspended, why (AiSuspension.tsx).
// Free use needs no account,
// so the section loads Firebase's SDK, the lazy sign-in module, only when someone signs in, or when
// this browser remembers a session, which it then shows with the subscriber that the account
// service sees. Google's sign-in opens the sign-in page, which comes back here (vite/account.ts).
import { Alert, Anchor, Button, Group, PasswordInput, Stack, Text, TextInput } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import type { SettingsSection } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { lazyPart } from '@microquant/ui-core/core/common/lazy-part.tsx';
import { useBusyFocus } from '@microquant/ui-core/core/hooks/useBusyFocus.ts';
import { pathOpeningSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { SectionIntro, SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { useRouterState } from '@tanstack/react-router';
import { Suspense, useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { PAID } from '#paid';
import { messageOf } from '../errors.ts';
import type { AccountPanelProps } from '../paid-slots.ts';
import { loadAccountAuth } from './access.ts';
import { AccountData } from './AccountData.tsx';
import { AiSuspensionNotice } from './AiSuspension.tsx';
import { ACCOUNT, googleSignInUrl, onRememberedSignIn, rememberedSignIn, rememberSignIn, type AccountConfig } from './config.ts';
import { whoAmI } from './service.ts';
import { StoragePanel } from './Storage.tsx';
import { resetNeedsEmail, resetSent, sendReset } from './password.ts';
import { signInEnded, signInEndedMessage, signInMessage } from './sign-in-errors.ts';
import { BILLING } from './subscribe.ts';
import type { Session } from './types.ts';

/** The app's own plan and AI credits, where the build offers subscribing, with the documents a checkout links. */
const ownPlanPanel = (billing: NonNullable<typeof BILLING>) => () =>
  import('./Billing.tsx').then(({ PlanPanel: Panel }) => ({
    default: ({ session }: AccountPanelProps) => <Panel config={billing.config} session={session} documents={billing.documents} />,
  }));

/**
 * The plan and the AI credits, loaded once a subscriber's section shows them, so the app's first
 * load carries none of billing: the paid side's, where `#paid` gives its screens, or the app's own.
 */
const loadPlanPanel = PAID.ui === undefined ? (BILLING === null ? null : ownPlanPanel(BILLING)) : PAID.ui.accountPanel;
const PlanPanel = loadPlanPanel === null ? null : lazyPart(loadPlanPanel);

/** Where Google's sign-in goes: the sign-in page, which unloads the app. Tests watch it. */
export const navigation = { assign: (url: string) => location.assign(url) };

/** Whether this browser remembers a session, kept up to date. */
export function useRememberedSignIn(): boolean {
  return useSyncExternalStore(onRememberedSignIn, rememberedSignIn);
}

/** What went wrong, in the chosen language when it's Firebase's, or as the account service said it. */
const accountMessage = (error: unknown): string => signInMessage(error) ?? messageOf(error);

type State =
  | { kind: 'signed-out' }
  | { kind: 'loading' }
  | { kind: 'signed-in'; session: Session; subject?: string; problem?: string };

function AccountForm({ config }: { config: AccountConfig }) {
  const [state, setState] = useState<State>(() => (rememberedSignIn() ? { kind: 'loading' } : { kind: 'signed-out' }));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // Sign out, and the form's buttons, which the browser takes the focus from while they're busy
  const signOutRef = useBusyFocus(busy);
  const formRef = useBusyFocus<HTMLFormElement>(busy);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);
  // What the section says once it signed out for the subscriber, such as after deleting the account
  const [notice, setNotice] = useState<string>();
  // The app's page that Settings is open over, which Google's sign-in comes back to, with this
  // section open again, so the subscriber sees that they're signed in, or why not
  const here = useRouterState({ select: (router) => router.location.href });

  // A sign-in that Firebase says has ended, which its SDK has signed out already: the section
  // forgets it, and shows the form with why, rather than the session that's gone
  const end = useCallback((problem?: unknown) => {
    rememberSignIn(false);
    setState({ kind: 'signed-out' });
    setSent(false);
    setError(undefined);
    setNotice(signInEndedMessage(problem));
  }, []);

  // The subscriber the account service sees, which only a verified email has. The section's
  // session ends it wherever a call's token is refused so, whoAmI's or any panel's.
  const show = useCallback(
    async (given: Session) => {
      const session: Session = {
        ...given,
        idToken: async (force) => {
          try {
            return await given.idToken(force);
          } catch (problem) {
            if (signInEnded(problem)) end(problem);
            throw problem;
          }
        },
      };
      setState({ kind: 'signed-in', session });
      if (!session.verified) {
        return;
      }
      try {
        setState({ kind: 'signed-in', session, subject: await whoAmI(config, session) });
      } catch (problem) {
        if (!signInEnded(problem)) {
          setState({ kind: 'signed-in', session, problem: accountMessage(problem) });
        }
      }
    },
    [config, end],
  );

  useEffect(() => {
    if (!rememberedSignIn()) {
      return;
    }
    let live = true;
    void (async () => {
      try {
        const session = await (await loadAccountAuth(config)).current();
        if (!live) return;
        if (session === null) {
          // Remembered here, but Firebase has signed it out, as it does once a sign-in has ended
          end();
        } else {
          await show(session);
        }
      } catch (problem) {
        if (live) {
          setState({ kind: 'signed-out' });
          setError(accountMessage(problem));
        }
      }
    })();
    return () => {
      live = false;
    };
    // Once, when the section opens: config, the build's ACCOUNT, and so end and show don't change while it's open
  }, [config, end, show]);

  const withEmail = (create: boolean) => async (event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const auth = await loadAccountAuth(config);
      const session = create ? await auth.createAccount(email.trim(), password) : await auth.signInWithEmail(email.trim(), password);
      rememberSignIn(true);
      setPassword('');
      setSent(false);
      if (create) {
        // The account exists and is signed in now, whether or not its email goes
        try {
          await auth.sendVerification();
          setSent(true);
        } catch (problem) {
          setError(t('Account created, but the link to verify it wasn’t sent. {reason}', { reason: accountMessage(problem) }));
        }
      }
      await show(session);
    } catch (problem) {
      setError(accountMessage(problem));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setError(undefined);
    setBusy(true);
    try {
      await (await loadAccountAuth(config)).signOut();
      rememberSignIn(false);
      setState({ kind: 'signed-out' });
      setSent(false);
    } catch (problem) {
      setError(accountMessage(problem));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(undefined);
    try {
      await (await loadAccountAuth(config)).sendVerification();
      setSent(true);
    } catch (problem) {
      setError(accountMessage(problem));
    }
  };

  // Firebase's password-reset email to the email typed, with the same notice whether the account exists or not
  const forgot = async () => {
    setError(undefined);
    setNotice(undefined);
    if (email.trim() === '') {
      setError(resetNeedsEmail());
      return;
    }
    setBusy(true);
    try {
      const auth = await loadAccountAuth(config);
      await sendReset((address) => auth.sendPasswordReset(address), email.trim());
      setNotice(resetSent());
    } catch (problem) {
      setError(accountMessage(problem));
    } finally {
      setBusy(false);
    }
  };

  const google = () => {
    navigation.assign(googleSignInUrl(import.meta.env.BASE_URL, pathOpeningSettings(here, ACCOUNT_SETTINGS.id)));
  };

  return (
    <Stack gap={0}>
      <SectionIntro>
        {t('Needed only to subscribe, or to sync the workspace across browsers.')}
      </SectionIntro>
      {notice && state.kind === 'signed-out' && (
        <Alert color="blue" variant="light" mb="sm" data-testid="account-notice">
          {notice}
        </Alert>
      )}
      {error && (
        <Alert color="red" variant="light" mb="sm" data-testid="account-error">
          {error}
        </Alert>
      )}
      {state.kind === 'loading' && (
        <SettingsGroup>
          <Text size="sm" c="dimmed">
            {t('Checking sign-in…')}
          </Text>
        </SettingsGroup>
      )}
      {state.kind === 'signed-in' && (
        <SettingsGroup>
          <Stack gap="xs" align="flex-start" data-testid="account-signed-in">
            <Text size="sm" fw={500}>
              {t('Signed in as {email}', { email: state.session.email })}
            </Text>
            {!state.session.verified && (
              <>
                <Text size="xs" c="dimmed">
                  {sent
                    ? t('Link sent to {email}. Verify the email to subscribe, then reopen Settings.', { email: state.session.email })
                    : t('Verify the email to subscribe, then reopen Settings.')}
                </Text>
                <Button size="xs" variant="default" onClick={() => void resend()}>
                  {t('Resend link')}
                </Button>
              </>
            )}
            {state.subject && (
              <Text size="xs" c="dimmed" data-testid="account-subject">
                {t('Account ID: {id}', { id: state.subject })}
              </Text>
            )}
            {state.problem && (
              <Text size="xs" c="red">
                {state.problem}
              </Text>
            )}
            {state.subject && <AiSuspensionNotice config={config} session={state.session} />}
            {PlanPanel !== null && state.subject && (
              <Suspense fallback={null}>
                <PlanPanel config={config} session={state.session} />
              </Suspense>
            )}
            {state.subject && <StoragePanel config={config} session={state.session} />}
            {state.subject && (
              <AccountData
                config={config}
                session={state.session}
                auth={() => loadAccountAuth(config)}
                onSignedOut={(text) => {
                  rememberSignIn(false);
                  setState({ kind: 'signed-out' });
                  setSent(false);
                  setError(undefined);
                  setNotice(text);
                }}
              />
            )}
            <Button ref={signOutRef} size="xs" variant="default" loading={busy} onClick={() => void signOut()}>
              {t('Sign out')}
            </Button>
          </Stack>
        </SettingsGroup>
      )}
      {state.kind === 'signed-out' && (
        <>
          <SettingsGroup>
            <Button variant="default" onClick={google} data-testid="account-google">
              {t('Sign in with Google')}
            </Button>
          </SettingsGroup>
          <SettingsGroup>
            <form ref={formRef} onSubmit={(event) => void withEmail(false)(event)}>
              <Stack gap="xs">
                <TextInput label={t('Email')} type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.currentTarget.value)} />
                <PasswordInput
                  label={t('Password')} autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.currentTarget.value)}
                />
                <Group gap="xs">
                  <Button type="submit" size="xs" loading={busy}>
                    {t('Sign in')}
                  </Button>
                  <Button size="xs" variant="default" disabled={busy || email === '' || password === ''} onClick={() => void withEmail(true)()}>
                    {t('Create account')}
                  </Button>
                </Group>
                <Anchor component="button" type="button" size="xs" disabled={busy} onClick={() => void forgot()} data-testid="account-forgot" style={{ alignSelf: 'flex-start' }}>
                  {t('Forgot password?')}
                </Anchor>
              </Stack>
            </form>
          </SettingsGroup>
        </>
      )}
    </Stack>
  );
}

function AccountSettingsForm() {
  return ACCOUNT === null ? null : <AccountForm config={ACCOUNT} />;
}

/** Whether this browser has a session, as the list says it, with no request. */
function useAccountStatus(): string {
  return useRememberedSignIn() ? t('Signed in') : t('Not signed in');
}

/** The section, where the build offers sign-in. */
export const ACCOUNT_SETTINGS: SettingsSection = {
  id: 'account',
  get label() {
    return t('Account');
  },
  icon: 'tabler:user-circle',
  useStatus: useAccountStatus,
  Component: AccountSettingsForm,
};
