// The dialogs that set up and unlock the vault of the user's secrets (secrets.ts): the first
// passphrase, and the unlock by passkey or passphrase, which Settings' Secrets tab opens, and which a
// brick's request that needs a secret's value opens where the vault is locked (egress-window.ts).
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Group, PasswordInput, Stack, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { t } from '@microquant/model/core/i18n/locale';
import { messageOf } from '../errors.ts';
import { MIN_PASSPHRASE, secretVault, WrongPassphrase } from './vault.ts';

// Over the Settings dialog, whose z-index is 202, so that each dialog shows above it
export const OVER_SETTINGS = 203;

/** Why `passphrase` can't protect the secrets, or undefined when it can. */
export function passphraseError(passphrase: string): string | undefined {
  return [...passphrase].length < MIN_PASSPHRASE ? t('Use a passphrase of at least {count} characters.', { count: MIN_PASSPHRASE }) : undefined;
}

/** The first passphrase's form, which sets the vault up and unlocks it. */
export function SetPassphraseForm({ onDone, onCancel }: { onDone(): void; onCancel(): void }) {
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problem = passphraseError(passphrase) ?? (passphrase === again ? undefined : t("The passphrases don't match."));
    setError(problem);
    if (problem !== undefined) return;
    setBusy(true);
    secretVault().create(passphrase).then(onDone, (err: unknown) => {
      setBusy(false);
      setError(messageOf(err));
    });
  };
  return (
    <form onSubmit={submit}>
      <Stack gap="sm">
        <Text size="sm">
          {t(
            'Secrets are encrypted in this browser with a key that your passphrase unlocks. Nobody can recover it for you: if you forget it, you will have to enter the secrets again. Once they are set up, you can add a passkey to unlock them instead.',
          )}
        </Text>
        <PasswordInput label={t('Passphrase')} value={passphrase} onChange={(event) => setPassphrase(event.currentTarget.value)} data-autofocus data-testid="secrets-passphrase" />
        <PasswordInput label={t('Passphrase again')} value={again} onChange={(event) => setAgain(event.currentTarget.value)} data-testid="secrets-passphrase-again" />
        {error !== undefined && (
          <Text c="red" size="sm" role="alert">
            {error}
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          <Button type="submit" loading={busy} data-testid="secrets-set-passphrase">
            {t('Set passphrase')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/** The unlock's form: by one of the vault's passkeys, where it has any, or by its passphrase. */
export function UnlockForm({ onDone, onCancel, reason }: { onDone(): void; onCancel(): void; reason?: string }) {
  const [passkeys, setPasskeys] = useState(0);
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    secretVault().state().then(({ passkeys }) => setPasskeys(passkeys), () => {});
  }, []);
  const failed = (err: unknown) => {
    setBusy(false);
    setError(err instanceof WrongPassphrase ? t("That passphrase doesn't unlock the secrets.") : messageOf(err));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    secretVault().unlockWithPassphrase(passphrase).then(onDone, failed);
  };
  return (
    <form onSubmit={submit}>
      <Stack gap="sm">
        {reason !== undefined && <Text size="sm">{reason}</Text>}
        {passkeys > 0 && (
          <Button
            variant="light"
            onClick={() => {
              setBusy(true);
              secretVault().unlockWithPasskey().then(onDone, failed);
            }}
            disabled={busy}
            data-testid="secrets-unlock-passkey"
          >
            {t('Unlock with a passkey')}
          </Button>
        )}
        <PasswordInput label={t('Passphrase')} value={passphrase} onChange={(event) => setPassphrase(event.currentTarget.value)} data-autofocus data-testid="secrets-unlock-passphrase" />
        {error !== undefined && (
          <Text c="red" size="sm" role="alert">
            {error}
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          <Button type="submit" loading={busy} data-testid="secrets-unlock">
            {t('Unlock')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/**
 * Opens the dialog that unlocks the vault, or sets it up where it has no passphrase yet, and
 * resolves whether it's unlocked once the dialog closes. `reason` says why it's asked.
 */
export async function openUnlock(reason?: string): Promise<boolean> {
  const vault = secretVault();
  if (vault.unlocked) return true;
  const { exists } = await vault.state();
  return new Promise((resolve) => {
    const id = `unlock-secrets-${Date.now()}`;
    let settled = false;
    const close = (unlocked: boolean) => {
      if (settled) return;
      settled = true;
      modals.close(id);
      resolve(unlocked);
    };
    modals.open({
      modalId: id,
      title: exists ? t('Unlock secrets') : t('Set a passphrase for secrets'),
      zIndex: OVER_SETTINGS,
      closeOnClickOutside: false,
      onClose: () => close(vault.unlocked),
      children: exists ? (
        <UnlockForm reason={reason} onDone={() => close(true)} onCancel={() => close(false)} />
      ) : (
        <SetPassphraseForm onDone={() => close(true)} onCancel={() => close(false)} />
      ),
    });
  });
}
