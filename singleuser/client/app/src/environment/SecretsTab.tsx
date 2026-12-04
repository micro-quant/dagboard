// Settings → Environments → Secrets: the secrets the user's own Logic Bricks use, such as API keys,
// kept in this browser alone, encrypted (secrets.ts). It looks and works as the multi-user
// edition's Environments page's Secrets tab does: a table of names and allowed hosts, New Secret,
// and each row's Delete and Edit, in the same dialogs, so a user of both editions finds the same
// steps. Above the table, the vault's bar says whether the secrets are unlocked in this tab, and
// locks, unlocks, adds a passkey, and exports and imports them.
import { useEffect, useMemo, useState } from 'react';
import { ActionIcon, Badge, Box, Button, FileButton, Group, PasswordInput, Stack, Text, Title, useComputedColorScheme } from '@mantine/core';
import { modals, openContextModal } from '@mantine/modals';
import { t } from '@microquant/model/core/i18n/locale';
import { UncontrolledCommonForm } from '@microquant/ui-core/core/common/CommonForm/UncontrolledCommonForm.tsx';
import type { EnvironmentTab } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import type { FormMessage } from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import { CustomGroup } from '@microquant/ui-kit/core/custom/CustomGroup.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MantineReactTable, useMantineReactTable, type MRT_ColumnDef } from 'mantine-react-table-open';
import { messageOf } from '../errors.ts';
import { onEnvironmentChange } from './db.ts';
import { SecretStore, type SecretInfo } from './secrets.ts';
import { openUnlock, OVER_SETTINGS } from './UnlockSecrets.tsx';
import { variableNameError } from './VariablesTab.tsx';
import { secretVault, WrongPassphrase } from './vault.ts';

const SECRETS_KEY = ['environment', 'secrets'] as const;

const store = new SecretStore();

/** Most allowed hosts a secret can have, as in the multi-user edition. */
export const MAX_ALLOWED_HOSTS = 20;

const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Why `host` can't be one a secret may be sent to, or undefined when it can, as the multi-user
 * edition checks it: a name or IP address, or "*." and a name of at least two labels, with an
 * optional ":port".
 */
export function allowedHostError(host: string): string | undefined {
  const h = host.trim().toLowerCase();
  if (h.includes('/')) return t('Enter a host name, not a URL: "{host}"', { host });
  let name = h;
  let port: string | undefined;
  const bracketed = /^\[(.+)\](?::([^:]*))?$/.exec(h);
  const parts = h.split(':');
  if (bracketed) {
    name = bracketed[1] ?? '';
    port = bracketed[2];
  } else if (parts.length === 2) {
    name = parts[0] ?? '';
    port = parts[1];
  }
  if (port !== undefined && !(/^[1-9][0-9]{0,4}$/.test(port) && Number(port) <= 65535)) return t('Bad port in "{host}"', { host });
  if (name.includes(':')) return /^[0-9a-f:.]+$/.test(name) ? undefined : t('Bad host "{host}"', { host });
  const wildcard = name.startsWith('*.');
  const labels = (wildcard ? name.slice(2) : name).split('.');
  if (wildcard && labels.length < 2) return t('"{host}" is too broad: use *. with a name of at least two labels', { host });
  if (!labels.every((label) => HOST_LABEL.test(label))) return t('Bad host "{host}"', { host });
  return undefined;
}

/** Why a secret can't have `hosts`, or undefined when it can: it needs at least one, and at most MAX_ALLOWED_HOSTS. */
export function secretHostsError(hosts: readonly string[] | null): string | undefined {
  if (!hosts?.some((host) => host.trim())) return t('A secret needs at least one allowed host');
  if (hosts.length > MAX_ALLOWED_HOSTS) return t('A secret can have at most {count} allowed hosts', { count: MAX_ALLOWED_HOSTS });
  for (const host of hosts) {
    const error = allowedHostError(host);
    if (error !== undefined) return error;
  }
  return undefined;
}

/** A secret's hosts as they're kept: trimmed, lower-cased, without empties or duplicates. */
export const normalizeHosts = (hosts: readonly string[]): string[] => [...new Set(hosts.map((host) => host.trim().toLowerCase()).filter(Boolean))];

/** The secrets this browser keeps, without their values, read again whenever a tab changes them. */
function useSecrets() {
  const client = useQueryClient();
  useEffect(() => onEnvironmentChange(() => void client.invalidateQueries({ queryKey: SECRETS_KEY })), [client]);
  return useQuery({ queryKey: SECRETS_KEY, queryFn: () => store.list() });
}

/** Whether this tab's vault is unlocked, and whether it's set up, as they change. */
function useVault() {
  const vault = secretVault();
  const [unlocked, setUnlocked] = useState(vault.unlocked);
  const { data: state, refetch } = useQuery({ queryKey: [...SECRETS_KEY, 'vault'], queryFn: () => vault.state() });
  useEffect(() => vault.onChange(() => setUnlocked(vault.unlocked)), [vault]);
  useEffect(() => onEnvironmentChange(() => void refetch()), [refetch]);
  return { unlocked, exists: state?.exists ?? false, passkeys: state?.passkeys ?? 0 };
}

const ALLOWED_HOSTS_INFO = () =>
  t(
    'The hosts this secret may be sent to, such as api.example.com, *.example.com or api.example.com:8443. A secret needs at least one. Logic Bricks see only a placeholder, and the value only ever goes to requests to these hosts.',
  );

/** New Secret's form, or Edit's for the secret named `name`, whose name stays and whose value is entered again. */
export function CreateSecretForm({ name: editing, hosts: initialHosts, takenNames }: { name?: string; hosts?: string[]; takenNames: readonly string[] }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: ({ name, value, hosts }: { name: string; value: string; hosts: string[] }) => secretVault().save(name, value, hosts),
    onSuccess: () => client.invalidateQueries({ queryKey: SECRETS_KEY }),
  });
  const [message, setMessage] = useState<FormMessage | undefined>(undefined);
  const nameError = (name: string | null) => {
    if (editing !== undefined) return undefined;
    return variableNameError(name) ?? (takenNames.includes(name!) ? t('There is a secret of this name already: edit that one to change its value') : undefined);
  };
  return (
    <UncontrolledCommonForm
      initialValues={{ name: editing ?? '', value: '', hosts: initialHosts ?? [] }}
      onSubmit={({ name, value, hosts }) => {
        // The fields check themselves only once they lose focus, so check them here too
        const error = nameError(name ?? null) ?? (value ? undefined : t('Value is required')) ?? secretHostsError(hosts ?? null);
        if (error !== undefined) {
          setMessage({ error });
          return;
        }
        setMessage(undefined);
        save.mutateAsync({ name: name!, value: value!, hosts: normalizeHosts(hosts ?? []) })
          .then(() => modals.closeAll())
          .catch((err: unknown) => setMessage({ error: t("The secret wasn't saved: {reason}", { reason: messageOf(err) }) }));
      }}
      onCancel={() => modals.closeAll()}
      isLoading={save.isPending}
      message={message}
      fields={
        [
          {
            type: 'str',
            container: 'scalar',
            name: 'name',
            label: t('Name'),
            required: true,
            initValue: editing ?? '',
            disabled: editing !== undefined,
            isValid: nameError,
          },
          {
            type: 'str',
            container: 'scalar',
            name: 'value',
            label: t('Value'),
            required: true,
            initValue: '',
            isValid: (value: string | null) => (value ? undefined : t('Value is required')),
          },
          {
            type: 'str',
            container: 'array',
            name: 'hosts',
            label: t('Allowed hosts'),
            placeholder: 'api.example.com',
            required: true,
            initValue: initialHosts ?? [],
            info: { description: ALLOWED_HOSTS_INFO() },
            isValid: secretHostsError,
          },
        ] as const
      }
    />
  );
}

/** Import's form: the exported file's passphrase. */
function ImportForm({ text }: { text: string }) {
  const client = useQueryClient();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        secretVault()
          .import(text, passphrase)
          .then(() => {
            void client.invalidateQueries({ queryKey: SECRETS_KEY });
            modals.closeAll();
          }, (err: unknown) => {
            setBusy(false);
            setError(err instanceof WrongPassphrase ? t("That passphrase doesn't unlock this file.") : messageOf(err));
          });
      }}
    >
      <Stack gap="sm">
        <Text size="sm">{t('Enter the passphrase the secrets had when they were exported. Secrets of the same names are replaced.')}</Text>
        <PasswordInput label={t('Passphrase')} value={passphrase} onChange={(event) => setPassphrase(event.currentTarget.value)} data-autofocus />
        {error !== undefined && (
          <Text c="red" size="sm" role="alert">
            {error}
          </Text>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={() => modals.closeAll()}>
            {t('Cancel')}
          </Button>
          <Button type="submit" loading={busy}>
            {t('Import')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

/** The vault's bar: locked or unlocked, and its actions. */
function VaultBar() {
  const { unlocked, exists, passkeys } = useVault();
  const [error, setError] = useState<string | undefined>(undefined);
  const run = (work: () => Promise<unknown>) => {
    setError(undefined);
    work().catch((err: unknown) => setError(messageOf(err)));
  };
  const exportSecrets = async () => {
    const url = URL.createObjectURL(await secretVault().export());
    const link = Object.assign(document.createElement('a'), { href: url, download: 'dagboard-secrets.json' });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importFile = (file: File | null) => {
    if (file === null) return;
    run(async () => {
      if (exists && !(await openUnlock())) return;
      const text = await file.text();
      modals.open({ title: t('Import secrets'), zIndex: OVER_SETTINGS, closeOnClickOutside: false, children: <ImportForm text={text} /> });
    });
  };
  return (
    <Stack gap={4} pb="xs">
      <Group gap="xs" data-testid="secrets-vault">
        {!exists ? (
          <Badge color="gray" variant="light" data-testid="secrets-state">
            {t('No passphrase yet')}
          </Badge>
        ) : unlocked ? (
          <Badge color="green" variant="light" leftSection={<CustomIconWrapper icon="tabler:lock-open" size="xs" />} data-testid="secrets-state">
            {t('Unlocked in this tab')}
          </Badge>
        ) : (
          <Badge color="gray" variant="light" leftSection={<CustomIconWrapper icon="tabler:lock" size="xs" />} data-testid="secrets-state">
            {t('Locked')}
          </Badge>
        )}
        {unlocked ? (
          <>
            <Button size="compact-xs" variant="subtle" onClick={() => secretVault().lock()} data-testid="secrets-lock">
              {t('Lock')}
            </Button>
            <Button size="compact-xs" variant="subtle" onClick={() => run(() => secretVault().addPasskey())}>
              {passkeys > 0 ? t('Add another passkey') : t('Add a passkey')}
            </Button>
            <Button size="compact-xs" variant="subtle" onClick={() => run(exportSecrets)}>
              {t('Export')}
            </Button>
          </>
        ) : (
          <Button size="compact-xs" variant="subtle" onClick={() => run(() => openUnlock())} data-testid="secrets-open-unlock">
            {exists ? t('Unlock') : t('Set passphrase')}
          </Button>
        )}
        <FileButton onChange={importFile} accept="application/json,.json">
          {(props) => (
            <Button size="compact-xs" variant="subtle" {...props}>
              {t('Import')}
            </Button>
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

/** The Secrets tab: its title, New Secret, what secrets are, the vault's bar, and their table. */
function Secrets() {
  const { data: secrets = [], isError } = useSecrets();
  const client = useQueryClient();
  const remove = useMutation({ mutationFn: (name: string) => secretVault().delete(name), onSuccess: () => client.invalidateQueries({ queryKey: SECRETS_KEY }) });
  const colorScheme = useComputedColorScheme();

  const columns = useMemo<MRT_ColumnDef<SecretInfo>[]>(
    () => [
      { accessorKey: 'name', header: t('Name'), size: 200 },
      {
        accessorKey: 'hosts',
        header: t('Allowed hosts'),
        size: 200,
        Cell: ({ row }) =>
          row.original.hosts.length > 0 ? (
            <Text size="sm" truncate="end">
              {row.original.hosts.join(', ')}
            </Text>
          ) : (
            <Badge color="red" variant="light" size="sm">
              {t('Not usable: add allowed hosts')}
            </Badge>
          ),
      },
    ],
    [],
  );

  // A secret's value is saved encrypted, so its form opens once the vault is unlocked
  const openForm = (name?: string, hosts?: string[]) => {
    void openUnlock().then((unlocked) => {
      if (!unlocked) return;
      modals.open({
        title: name === undefined ? t('Create new secret') : t('Edit secret {name}', { name }),
        closeOnClickOutside: false,
        zIndex: OVER_SETTINGS,
        children: <CreateSecretForm name={name} hosts={hosts} takenNames={secrets.map((secret) => secret.name)} />,
      });
    });
  };

  const table = useMantineReactTable({
    columns,
    data: secrets,
    enableColumnActions: false,
    enableColumnFilters: false,
    enablePagination: false,
    enableBottomToolbar: false,
    enableSorting: false,
    enableTopToolbar: false,
    enableStickyHeader: true,
    enableRowActions: true,
    positionActionsColumn: 'last',
    displayColumnDefOptions: { 'mrt-row-actions': { size: 100, header: t('Actions') } },
    renderRowActions: ({ row }) => {
      const { name, hosts } = row.original;
      return (
        <CustomGroup wrap="nowrap">
          <ActionIcon
            onClick={() =>
              openContextModal({
                modal: 'DeletionModal',
                title: t('Delete secret'),
                zIndex: OVER_SETTINGS,
                innerProps: {
                  message: t('This will delete secret "{name}".', { name }),
                  subtitle: t('This action cannot be undone'),
                  confirmButtonText: t('Delete'),
                  // The dialog waits for the delete, busy, and shows why it failed
                  onDelete: () => remove.mutateAsync(name),
                },
              })
            }
            aria-label={t('Delete secret {name}', { name })}
          >
            <CustomIconWrapper icon="tabler:trash" size="md" />
          </ActionIcon>
          <ActionIcon onClick={() => openForm(name, hosts)} aria-label={t('Edit secret {name}', { name })}>
            <CustomIconWrapper icon="tabler:edit" size="md" />
          </ActionIcon>
        </CustomGroup>
      );
    },
    renderEmptyRowsFallback: () => (
      <Text c="dimmed" size="sm" ta="center" py="md" data-testid="secrets-empty">
        {isError ? t("This browser's secrets couldn't be read.") : t('There are no secrets yet. Add one with New Secret.')}
      </Text>
    ),
    initialState: { density: 'xs' },
    mantineTableProps: {
      highlightOnHover: false,
      withColumnBorders: true,
      withRowBorders: colorScheme === 'light',
      withTableBorder: colorScheme === 'light',
      style: { tableLayout: 'fixed' },
    },
  });

  return (
    <Box w="100%">
      <Group justify="space-between">
        <Title order={2} size="h4" pb="xs">
          {t('Secrets')}
        </Title>
        <CustomButton size="xs" leftIcon={<CustomIconWrapper icon="tabler:plus" />} onClick={() => openForm()} data-testid="new-secret">
          {t('New Secret')}
        </CustomButton>
      </Group>
      <Text c="dimmed" size="sm" pb="xs">
        {t(
          'Secrets hold values such as API keys that your Logic Bricks send to other services. Once you create a secret you cannot view the value again. A brick reads a placeholder from its environment, such as with os.getenv("API_KEY"), and this browser puts the value in place of the placeholder only in a request to one of the secret\'s allowed hosts, over HTTPS. Secrets stay in this browser, encrypted: they are not in the workspace, its backups or anything you share. Bricks from a source you have not trusted get none.',
        )}
      </Text>
      <VaultBar />
      <Box data-testid="secrets-table">
        <MantineReactTable table={table} />
      </Box>
    </Box>
  );
}

/** Settings → Environments' Secrets tab. */
export const SECRETS_TAB: EnvironmentTab = {
  id: 'secrets',
  get label() {
    return t('Secrets');
  },
  icon: 'tabler:lock-square',
  Component: Secrets,
};
