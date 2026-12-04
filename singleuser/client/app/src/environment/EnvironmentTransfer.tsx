// Export and Import, beside New Variable and New Secret: one file with this browser's variables and
// its secrets, encrypted (transfer.ts), and its import, which shows what each item of the file would
// change, and replaces this browser's only where the user ticks Replace.
import { useEffect, useState, type FormEvent } from 'react';
import { Badge, Button, Checkbox, FileButton, Group, PasswordInput, ScrollArea, Stack, Table, Text } from '@mantine/core';
import { modals } from '@mantine/modals';
import { t } from '@microquant/model/core/i18n/locale';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useQueryClient } from '@tanstack/react-query';
import { messageOf } from '../errors.ts';
import { SecretStore } from './secrets.ts';
import {
  ENVIRONMENT_FILE, itemKey, itemsToSave, NotAnExport, planImport, readEnvironmentFile, writeEnvironmentFile, type EnvironmentFile, type ImportItem, type ImportStatus,
} from './transfer.ts';
import { openUnlock, OVER_SETTINGS } from './UnlockSecrets.tsx';
import { VariableStore, type Variable } from './variables.ts';
import { secretVault, WrongPassphrase, type OpenedSecret } from './vault.ts';

const variables = new VariableStore();
const secrets = new SecretStore();

/** Downloads `text` as the file `name`. */
function download(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The export's text, once the secrets, where there are any, are unlocked; undefined where the user doesn't unlock them. */
export async function exportEnvironment(): Promise<string | undefined> {
  const kept = await secrets.list();
  if (kept.length > 0 && !(await openUnlock(t('Unlock your secrets to export them, encrypted.')))) return undefined;
  return writeEnvironmentFile({ variables: await variables.list(), ...(kept.length > 0 && { secrets: await secretVault().exported() }) });
}

/** This browser's variables, and its secrets with their values, which needs the vault unlocked where it has any. */
async function hereNow(): Promise<{ variables: Variable[]; secrets: OpenedSecret[] }> {
  const kept = await secrets.list();
  const values = kept.length > 0 ? await secretVault().values(kept.map(({ name }) => name)) : new Map<string, string>();
  return { variables: await variables.list(), secrets: kept.map(({ name, hosts }) => ({ name, hosts, value: values.get(name) ?? '' })) };
}

const STATUS: Record<ImportStatus, { color: string; label: () => string }> = {
  new: { color: 'green', label: () => t('New') },
  same: { color: 'gray', label: () => t('Same') },
  different: { color: 'orange', label: () => t('Different') },
};

/** The file's passphrase, for a file with secrets. */
function PassphraseStep({ onOpened, file }: { file: EnvironmentFile; onOpened(opened: OpenedSecret[], passphrase: string): void }) {
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    secretVault()
      .open(file.secrets!, passphrase)
      .then((opened) => onOpened(opened, passphrase), (err: unknown) => {
        setBusy(false);
        setError(err instanceof WrongPassphrase ? t("That passphrase doesn't unlock this file.") : messageOf(err));
      });
  };
  return (
    <form onSubmit={submit}>
      <Stack gap="sm">
        <Text size="sm">{t('This file has secrets. Enter the passphrase they had when they were exported.')}</Text>
        <PasswordInput label={t('Passphrase')} value={passphrase} onChange={(event) => setPassphrase(event.currentTarget.value)} data-autofocus data-testid="import-passphrase" />
        {error !== undefined && (
          <Text c="red" size="sm" role="alert">
            {error}
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={() => modals.closeAll()}>
            {t('Cancel')}
          </Button>
          <Button type="submit" loading={busy} data-testid="import-open">
            {t('Next')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/** The import's review: each item of the file, what it would change, and Replace for each different one. */
function ReviewStep({ items, passphrase }: { items: ImportItem[]; passphrase?: string }) {
  const client = useQueryClient();
  const [replace, setReplace] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const different = items.filter((item) => item.status === 'different');
  const toSave = itemsToSave(items, replace);
  const toggle = (key: string, on: boolean) =>
    setReplace((old) => {
      const next = new Set(old);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const save = async () => {
    for (const item of toSave) {
      if (item.kind === 'variable') {
        await variables.put({ name: item.name, value: item.value });
      } else {
        // A browser with no secrets yet takes the file's passphrase as its own
        await secretVault().ensure(passphrase!);
        await secretVault().save(item.name, item.value, item.hosts);
      }
    }
  };
  const detail = (item: ImportItem) => {
    if (item.status !== 'different') return null;
    if (item.kind === 'variable') return t('Here: {current}. In the file: {value}.', { current: item.current ?? '', value: item.value });
    return item.currentHosts !== undefined && item.currentHosts.join(', ') !== item.hosts.join(', ')
      ? t('Allowed hosts here: {current}. In the file: {hosts}.', { current: item.currentHosts.join(', '), hosts: item.hosts.join(', ') })
      : t('Another value');
  };
  return (
    <Stack gap="sm">
      {items.length === 0 ? (
        <Text size="sm">{t('This file has no variables or secrets.')}</Text>
      ) : (
        <>
          <Text size="sm">
            {t('New ones are added and the same ones left. A different one keeps its value here unless you tick Replace.')}
          </Text>
          {different.length > 1 && (
            <Checkbox
              label={t('Replace all different ones')}
              checked={different.every((item) => replace.has(itemKey(item)))}
              onChange={(event) => setReplace(event.currentTarget.checked ? new Set(different.map(itemKey)) : new Set())}
              data-testid="import-replace-all"
            />
          )}
          <ScrollArea.Autosize mah={360}>
            <Table data-testid="import-items" verticalSpacing={4}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('Kind')}</Table.Th>
                  <Table.Th>{t('Name')}</Table.Th>
                  <Table.Th>{t('Status')}</Table.Th>
                  <Table.Th>{t('Replace')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {items.map((item) => (
                  <Table.Tr key={itemKey(item)}>
                    <Table.Td>{item.kind === 'variable' ? t('Variable') : t('Secret')}</Table.Td>
                    <Table.Td>
                      <Text size="sm">{item.name}</Text>
                      {detail(item) !== null && (
                        <Text size="xs" c="dimmed">
                          {detail(item)}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Badge color={STATUS[item.status].color} variant="light" size="sm">
                        {STATUS[item.status].label()}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      {item.status === 'different' && (
                        <Checkbox
                          checked={replace.has(itemKey(item))}
                          onChange={(event) => toggle(itemKey(item), event.currentTarget.checked)}
                          aria-label={t('Replace {name}', { name: item.name })}
                        />
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
        </>
      )}
      {error !== undefined && (
        <Text c="red" size="sm" role="alert">
          {error}
        </Text>
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={() => modals.closeAll()}>
          {t('Cancel')}
        </Button>
        <Button
          loading={busy}
          disabled={toSave.length === 0}
          data-testid="import-save"
          onClick={() => {
            setBusy(true);
            setError(undefined);
            save().then(
              () => {
                void client.invalidateQueries({ queryKey: ['environment'] });
                modals.closeAll();
              },
              (err: unknown) => {
                setBusy(false);
                setError(messageOf(err));
              },
            );
          }}
        >
          {t('Import {count}', { count: toSave.length })}
        </Button>
      </Group>
    </Stack>
  );
}

/** The import's dialog: the file's passphrase where it has secrets, then its review. */
function ImportDialog({ file }: { file: EnvironmentFile }) {
  const hasSecrets = (file.secrets?.secrets.length ?? 0) > 0;
  const [review, setReview] = useState<{ items: ImportItem[]; passphrase?: string } | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const reviewWith = (opened: OpenedSecret[], passphrase?: string) => {
    hereNow().then(
      (here) => setReview({ items: planImport({ variables: file.variables, secrets: opened }, here), ...(passphrase !== undefined && { passphrase }) }),
      (err: unknown) => setError(messageOf(err)),
    );
  };
  // A file without secrets needs no passphrase: its review shows at once
  useEffect(() => {
    if (hasSecrets) return undefined;
    let open = true;
    hereNow().then(
      (here) => open && setReview({ items: planImport({ variables: file.variables, secrets: [] }, here) }),
      (err: unknown) => open && setError(messageOf(err)),
    );
    return () => {
      open = false;
    };
  }, [file, hasSecrets]);
  if (error !== undefined) {
    return (
      <Text c="red" size="sm" role="alert">
        {error}
      </Text>
    );
  }
  if (review !== undefined) return <ReviewStep items={review.items} {...(review.passphrase !== undefined && { passphrase: review.passphrase })} />;
  return hasSecrets ? <PassphraseStep file={file} onOpened={reviewWith} /> : null;
}

/** Opens the import's dialog for `text`, once this browser's secrets are unlocked where the file has secrets and this browser has any. */
export async function openImport(text: string): Promise<void> {
  const file = readEnvironmentFile(text);
  if ((file.secrets?.secrets.length ?? 0) > 0 && (await secretVault().state()).exists && !(await openUnlock(t("Unlock your secrets to compare them with the file's.")))) {
    return;
  }
  modals.open({ title: t('Import variables and secrets'), size: 'lg', zIndex: OVER_SETTINGS, closeOnClickOutside: false, children: <ImportDialog file={file} /> });
}

/** Export and Import, which both tabs show. */
export function TransferButtons() {
  const [error, setError] = useState<string | undefined>(undefined);
  const run = (work: () => Promise<unknown>) => {
    setError(undefined);
    work().catch((err: unknown) => setError(err instanceof NotAnExport ? t("This file isn't an export of variables and secrets.") : messageOf(err)));
  };
  return (
    <Stack gap={2} align="flex-end">
      <Group gap="xs">
        <CustomButton
          size="xs"
          variant="default"
          leftIcon={<CustomIconWrapper icon="tabler:download" />}
          onClick={() =>
            run(async () => {
              const text = await exportEnvironment();
              if (text !== undefined) download(text, ENVIRONMENT_FILE);
            })
          }
          data-testid="environment-export"
        >
          {t('Export')}
        </CustomButton>
        <FileButton onChange={(file) => file !== null && run(async () => openImport(await file.text()))} accept="application/json,.json">
          {(props) => (
            <CustomButton size="xs" variant="default" leftIcon={<CustomIconWrapper icon="tabler:upload" />} data-testid="environment-import" {...props}>
              {t('Import')}
            </CustomButton>
          )}
        </FileButton>
      </Group>
      {error !== undefined && (
        <Text c="red" size="sm" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}
