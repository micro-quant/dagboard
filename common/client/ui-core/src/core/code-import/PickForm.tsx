// The code import's first step: what the user converts, and what the AI vendor gets.
import {
  Alert,
  Button,
  CloseButton,
  Group,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import type { CodeImportLimits } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { useRef } from 'react';
import { flushSync } from 'react-dom';

import {
  codeExtensionsOf,
  codeTypesOf,
  convertibleOf,
  either,
  fileLabel,
  isTable,
  isWorkbook,
  problemOf,
  useVendorName,
  vendorLine,
  type Picked,
} from './conversion.ts';
import { FilePicker } from './FilePicker.tsx';

// A URL, the same in every language
const EXAMPLE_REPO = 'https://github.com/owner/repo';

/**
 * The code and its data files, or a workbook, or a CSV file, or a repo's URL, and the prompt, and
 * what the vendor gets. Choosing a file clears the URL, and typing a URL clears the file.
 */
export function PickForm({
  picked,
  setPicked,
  note,
  limits,
  saves,
  repos,
  onConvert,
}: {
  picked: Picked;
  setPicked: (picked: Picked) => void;
  note?: string;
  limits: CodeImportLimits;
  /** Whether the backend saves the conversion itself, as a backend without drafts does. */
  saves: boolean;
  /** Whether the backend converts a public GitHub repo, from its URL (convertRepo). */
  repos: boolean;
  onConvert: () => void;
}) {
  const vendor = useVendorName();
  const problem = problemOf(picked, limits);
  const { code, repo = '', data, prompt } = picked;
  const room = limits.maxDataFiles - data.length;
  const workbook = code !== null && isWorkbook(code.name);
  const table = code !== null && isTable(code.name);
  const types = codeTypesOf(limits);
  const intros = [
    ...types.map(({ intro }) => intro),
    ...(repos ? [t('a project in a public GitHub repo')] : []),
  ];
  return (
    <Stack>
      {note && <Alert color="blue">{note}</Alert>}
      <Text size="sm">
        {t(
          'The assistant turns {sources} into a dagboard: Logic Bricks for its logic, Input Bricks for its parameters, and Viz Bricks, such as charts and tables, for its results.',
          { sources: either(intros) }
        )}{' '}
        {saves
          ? t(
              "It's saved in your private folder to review, then keep or discard."
            )
          : t("You'll review it before anything is saved.")}
      </Text>
      <Stack gap={4}>
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm" data-testid="code-import-code">
            {code
              ? fileLabel(code)
              : t('No {kinds} yet', {
                  kinds: either(types.map(({ noun }) => noun)),
                })}
          </Text>
          <FilePicker
            label={
              code
                ? t('Choose another')
                : t('Choose {kinds}', {
                    kinds: either(types.map(({ pick }) => pick)),
                  })
            }
            accept={codeExtensionsOf(limits).join(',')}
            onPick={([file]) =>
              file && setPicked({ ...picked, code: file, repo: '' })
            }
          />
        </Group>
        {repos && (
          <TextInput
            label={t('Or a public GitHub repo URL')}
            description={t('Of the repo, or of a folder: {folder}', {
              folder: '…/tree/<branch>/<folder>',
            })}
            placeholder={EXAMPLE_REPO}
            value={repo}
            onChange={(event) =>
              setPicked({
                ...picked,
                code: null,
                repo: event.currentTarget.value,
              })
            }
            data-testid="code-import-repo"
          />
        )}
      </Stack>
      {workbook ? (
        <Text size="sm" data-testid="code-import-workbook">
          {t(
            'Each table in the workbook becomes a data file the Logic Bricks read.'
          )}
        </Text>
      ) : table ? (
        <Text size="sm" data-testid="code-import-table">
          {t(
            'The CSV file becomes a data file the Logic Bricks read. Say below what to make of it.'
          )}
        </Text>
      ) : (
        <DataFiles
          picked={picked}
          setPicked={setPicked}
          max={limits.maxDataFiles}
          room={room}
        />
      )}
      <Textarea
        label={t('Instructions (optional)')}
        placeholder={t(
          'Such as: one region at a time, with a chart of the weekly totals'
        )}
        autosize
        minRows={2}
        maxRows={6}
        value={prompt}
        onChange={(event) =>
          setPicked({ ...picked, prompt: event.currentTarget.value })
        }
      />
      <Text size="xs" c="dimmed" data-testid="code-import-vendor">
        {vendorLine(vendor, code?.name)}
      </Text>
      {problem && (
        <Text size="sm" c="red" role="alert">
          {problem}
        </Text>
      )}
      <Group justify="flex-end">
        <Button
          disabled={!convertibleOf(picked) || problem !== undefined}
          onClick={onConvert}
          data-step-action
        >
          {t('Convert')}
        </Button>
      </Group>
    </Stack>
  );
}

/** The data files the code reads, which the user adds and removes. */
function DataFiles({
  picked,
  setPicked,
  max,
  room,
}: {
  picked: Picked;
  setPicked: (picked: Picked) => void;
  max: number;
  room: number;
}) {
  const { data } = picked;
  const list = useRef<HTMLDivElement>(null);
  // The files are drawn by their place, so removing one keeps the focus on the Remove of the one
  // that moves into its place. Removing the last one takes its button with it, and the focus would
  // fall to the page, where a screen reader loses its place: it goes to the Remove of the file now
  // last, else to Add data files
  const remove = (i: number) => {
    flushSync(() =>
      setPicked({ ...picked, data: data.filter((_, j) => j !== i) })
    );
    const focused = document.activeElement;
    if (focused !== null && focused !== document.body) return;
    const buttons = list.current?.querySelectorAll<HTMLElement>('button') ?? [];
    buttons[buttons.length - 1]?.focus();
  };
  return (
    <Stack gap={4} ref={list}>
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm">{t('Data files, up to {max}', { max })}</Text>
        <FilePicker
          label={t('Add data files')}
          multiple
          disabled={room <= 0}
          onPick={(files) =>
            setPicked({ ...picked, data: [...data, ...files] })
          }
        />
      </Group>
      {data.map((file, i) => (
        <Group key={i} gap="xs" wrap="nowrap" data-testid="code-import-data">
          <Text size="sm">{fileLabel(file)}</Text>
          <CloseButton
            size="sm"
            aria-label={t('Remove {name}', { name: file.name })}
            onClick={() => remove(i)}
          />
        </Group>
      ))}
    </Stack>
  );
}
