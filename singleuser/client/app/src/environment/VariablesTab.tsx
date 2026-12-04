// Settings → Environments → Variables: the variables the user's own Logic Bricks get as
// environment variables, kept in this browser alone (variables.ts). It looks and works as the
// multi-user edition's Environments page's Variables tab does: a table of names and values, New
// Variable, and each row's Delete and Edit, in the same dialogs, so a user of both editions finds
// the same steps.
import { useEffect, useMemo, useState } from 'react';
import { ActionIcon, Box, Group, Text, Title, useComputedColorScheme } from '@mantine/core';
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
import { TransferButtons } from './EnvironmentTransfer.tsx';
import { onVariablesChange, VariableStore, type Variable } from './variables.ts';

// Over the Settings dialog, whose z-index is 202, so that each dialog shows above it
const OVER_SETTINGS = 203;

const VARIABLES_KEY = ['environment', 'variables'] as const;

const store = new VariableStore();

/** The variables this browser keeps, read again whenever a tab changes them. */
function useVariables() {
  const client = useQueryClient();
  useEffect(() => onVariablesChange(() => void client.invalidateQueries({ queryKey: VARIABLES_KEY })), [client]);
  return useQuery({ queryKey: VARIABLES_KEY, queryFn: () => store.list() });
}

/** Saves a variable, or deletes one, and reads the variables again. */
function useVariableMutations() {
  const client = useQueryClient();
  const onSuccess = () => client.invalidateQueries({ queryKey: VARIABLES_KEY });
  const save = useMutation({ mutationFn: (variable: Variable) => store.put(variable), onSuccess });
  const remove = useMutation({ mutationFn: (name: string) => store.delete(name), onSuccess });
  return { save, remove };
}

/**
 * Why `name` can't name a variable, or undefined when it can, as the multi-user edition checks it:
 * not empty, no space at either end, and no "=" or control character, which a brick's environment
 * can't hold in a name.
 */
export function variableNameError(name: string | null): string | undefined {
  if (!name) return t('Name is required');
  if (name.trim() !== name) return t('The name starts or ends with a space');
  if (name.includes('=')) return t('Enter the name alone, without "=": the value goes in its own field');
  if (/\p{Cc}/u.test(name)) return t('The name holds a control character');
  return undefined;
}

/** New Variable's form, or Edit's for the variable named `name`, whose name stays. */
export function CreateVariableForm({ name: editing, value: initial, takenNames }: { name?: string; value?: string; takenNames: readonly string[] }) {
  const { save } = useVariableMutations();
  const [message, setMessage] = useState<FormMessage | undefined>(undefined);
  const nameError = (name: string | null) => {
    if (editing !== undefined) return undefined;
    return variableNameError(name) ?? (takenNames.includes(name!) ? t('There is a variable of this name already: edit that one to change its value') : undefined);
  };
  return (
    <UncontrolledCommonForm
      initialValues={{ name: editing ?? '', value: initial ?? '' }}
      onSubmit={({ name, value }) => {
        // The fields check themselves only once they lose focus, so check them here too
        const error = nameError(name ?? null) ?? (value ? undefined : t('Value is required'));
        if (error !== undefined) {
          setMessage({ error });
          return;
        }
        setMessage(undefined);
        save.mutateAsync({ name: name!, value: value! })
          .then(() => modals.closeAll())
          .catch(() => setMessage({ error: t("The variable wasn't saved.") }));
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
            initValue: initial ?? '',
            isValid: (value: string | null) => (value ? undefined : t('Value is required')),
          },
        ] as const
      }
    />
  );
}

/** The Variables tab: its title, New Variable, what variables are, and their table. */
function Variables() {
  const { data: variables = [], isError } = useVariables();
  const { remove } = useVariableMutations();
  const colorScheme = useComputedColorScheme();

  const columns = useMemo<MRT_ColumnDef<Variable>[]>(
    () => [
      { accessorKey: 'name', header: t('Name'), size: 200 },
      { accessorKey: 'value', header: t('Value'), size: 200 },
    ],
    [],
  );

  const openForm = (name?: string, value?: string) =>
    modals.open({
      title: name === undefined ? t('Create new variable') : t('Edit variable {name}', { name }),
      closeOnClickOutside: false,
      zIndex: OVER_SETTINGS,
      children: <CreateVariableForm name={name} value={value} takenNames={variables.map((variable) => variable.name)} />,
    });

  const table = useMantineReactTable({
    columns,
    data: variables,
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
      const { name, value } = row.original;
      return (
        <CustomGroup wrap="nowrap">
          <ActionIcon
            onClick={() =>
              openContextModal({
                modal: 'DeletionModal',
                title: t('Delete variable'),
                zIndex: OVER_SETTINGS,
                innerProps: {
                  message: t('This will delete variable "{name}".', { name }),
                  subtitle: t('This action cannot be undone'),
                  confirmButtonText: t('Delete'),
                  // The dialog waits for the delete, busy, and shows why it failed
                  onDelete: () => remove.mutateAsync(name),
                },
              })
            }
            aria-label={t('Delete variable {name}', { name })}
          >
            <CustomIconWrapper icon="tabler:trash" size="md" />
          </ActionIcon>
          <ActionIcon onClick={() => openForm(name, value)} aria-label={t('Edit variable {name}', { name })}>
            <CustomIconWrapper icon="tabler:edit" size="md" />
          </ActionIcon>
        </CustomGroup>
      );
    },
    renderEmptyRowsFallback: () => (
      <Text c="dimmed" size="sm" ta="center" py="md" data-testid="variables-empty">
        {isError ? t("This browser's variables couldn't be read.") : t('There are no variables yet. Add one with New Variable.')}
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
          {t('Variables')}
        </Title>
        <Group gap="xs" align="flex-start">
          <TransferButtons />
          <CustomButton size="xs" leftIcon={<CustomIconWrapper icon="tabler:plus" />} onClick={() => openForm()} data-testid="new-variable">
            {t('New Variable')}
          </CustomButton>
        </Group>
      </Group>
      <Text c="dimmed" size="sm" pb="xs">
        {t(
          'Variables hold values that your Logic Bricks read from their environment, such as with os.getenv("REGION") in Python or Sys.getenv("REGION") in R. They stay in this browser: they are not in the workspace, its backups or anything you share. Bricks from a source you have not trusted get none. Put API keys in Secrets.',
        )}
      </Text>
      <Box data-testid="variables-table">
        <MantineReactTable table={table} />
      </Box>
    </Box>
  );
}

/** Settings → Environments' Variables tab. */
export const VARIABLES_TAB: EnvironmentTab = {
  id: 'variables',
  get label() {
    return t('Variables');
  },
  icon: 'tabler:variable',
  Component: Variables,
};
