// The trust dialog: before anything from outside the app runs, the user reads its files, a
// bundle's Logic Bricks and dagboards beside the warning, and trusts their author, or doesn't. A
// bundle's dialog also lists the app's Logic Bricks and the runtimes its dagboards use, and what the
// app lacks. Bricks run apart from the workspace, so the warning says what they still get:
// the internet, and the inputs and data files dagboards give them. A bundle's dialog also lists the
// outside widget packages that trusting it installs, with their files to read.
// An update of a source shows each file it changes as its diff. It shows no Iconify icon,
// as the bundles' other dialogs don't.
import { useState, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  Code,
  Group,
  Loader,
  Modal,
  NavLink,
  ScrollArea,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import type {
  BundlePreview,
  BundleWidget,
  UntrustedFile,
} from '@microquant/api-core';
import { displayText } from '@microquant/contracts/names';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import { Missing } from '../Missing.tsx';
import { WidgetPackages } from '../WidgetPackages.tsx';
import { useBusyFocus } from '../../hooks/useBusyFocus.ts';
import { useFocusReturnOnMount } from '../../hooks/useFocusReturnOnMount.ts';

// The code wraps long lines, so no part of what's trusted, such as a change at a long
// line's end, sits behind a horizontal scroll
const WRAPPED = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;

/** A file the user reviews: its text, once read, or why it can't be shown. */
export type TrustFile = Pick<UntrustedFile, 'path' | 'kind' | 'id'> & {
  text?: string;
  /** Why it has no text, such as a brick that's no longer in the workspace */
  missing?: string;
  /** What the list marks it with, in place of `changed`, such as an update's `new`. */
  badge?: string;
  /** What the dialog says of it above its text. */
  note?: string;
};

interface TrustDialogProps {
  opened: boolean;
  /** What the user trusts: the file's name, or the dagboard's. */
  name: string;
  files: TrustFile[];
  /** Whether the files are still being read. */
  reading?: boolean;
  /** The bricks whose code another import changed since the user last trusted them, by id, and the widgets' files it changed, by path. */
  changed?: string[];
  /**
   * The app's Logic Bricks its dagboards use, by the ids the app gives them: `<library>/<module.path>`
   * for a default source's library, shown as they are, and `_root.lib/<library>/<module.path>` for
   * any other, shown as `microquant/<library>/<module.path>`.
   */
  libraryBricks?: string[];
  runtimes?: BundlePreview['runtimes'];
  /** The outside widget packages a bundle carries, which trusting it installs. */
  widgets?: BundleWidget[];
  missing?: Pick<BundlePreview, 'missingRuntimes' | 'missingBricks'>;
  /** What a scan of its code found, when there's one. */
  findings?: ReactNode;
  /** The choice for what the workspace already has, when it has some. */
  conflicts?: ReactNode;
  trusting: boolean;
  /** Why the dialog asks again, such as an import another tab's save stopped. */
  note?: string;
  /** The backend's message when trusting failed. */
  failed?: string;
  /** What the list of bricks says when it has none. Default: No Logic Bricks of its own, in the user's language. */
  noBricks?: string;
  /** What the trust button says. Default: Trust and keep, in the user's language. */
  trustLabel?: string;
  /** Its z-index, above the modal it opens from, when there's one. Default: a modal's. */
  zIndex?: number;
  onTrust: () => void;
  onCancel: () => void;
}

export function TrustDialog({
  opened,
  name,
  files,
  reading = false,
  changed = [],
  libraryBricks = [],
  runtimes = [],
  widgets,
  missing,
  findings,
  conflicts,
  trusting,
  note,
  failed,
  noBricks = t('No Logic Bricks of its own'),
  trustLabel = t('Trust and keep'),
  zIndex,
  onTrust,
  onCancel,
}: TrustDialogProps) {
  const [chosen, setChosen] = useState<string | undefined>();
  // The changed bricks first, and else the first brick
  const shown =
    files.find(({ path }) => path === chosen) ??
    files.find((file) => isChanged(file, changed)) ??
    files.find(({ kind }) => kind === 'brick') ??
    files[0];
  const bricks = files.filter(({ kind }) => kind === 'brick');
  const dagboards = files.filter(({ kind }) => kind === 'dagboard');
  const widgetFiles = files.filter(({ kind }) => kind === 'widget');

  // A parent that shows it only while it's open mounts it open, where Mantine can't give the focus back
  useFocusReturnOnMount(opened);
  // Where trusting fails, the dialog stays to say why, and the trust button takes back the focus
  const trustRef = useBusyFocus(trusting);

  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      title={t('Review and trust {name}', { name })}
      size="xl"
      closeOnClickOutside={!trusting}
      closeOnEscape={!trusting}
      {...(zIndex !== undefined && { zIndex })}
    >
      <Stack>
        <Alert color="orange" title={t('Only trust code from people you know')}>
          <Stack gap={4}>
            <Text size="sm">
              {t(
                'The Logic Bricks in {name} are Python code that runs on this computer and can reach the internet. Run them only if you trust their author.',
                { name }
              )}
            </Text>
            <Text size="sm">
              {t(
                "They run apart from the rest of the app, so they can't read or change the workspace, but they get the inputs and data files their dagboards give them."
              )}
            </Text>
          </Stack>
        </Alert>
        {note && <Alert color="blue">{note}</Alert>}
        {reading ? (
          <Group gap="sm">
            <Loader size="sm" />
            <Text size="sm">{t('Reading its files…')}</Text>
          </Group>
        ) : (
          <Group
            align="stretch"
            gap="md"
            wrap="nowrap"
            data-testid="trust-files"
          >
            <ScrollArea.Autosize mah={360} w={240} style={{ flex: '0 0 auto' }}>
              <FileGroup
                title={t('Logic Bricks')}
                empty={noBricks}
                files={bricks}
                shown={shown}
                changed={changed}
                onChoose={setChosen}
              />
              {dagboards.length > 0 && (
                <FileGroup
                  title={t('Dagboards')}
                  files={dagboards}
                  shown={shown}
                  changed={changed}
                  onChoose={setChosen}
                />
              )}
              {widgetFiles.length > 0 && (
                <FileGroup
                  title={t('Widgets')}
                  files={widgetFiles}
                  shown={shown}
                  changed={changed}
                  onChoose={setChosen}
                />
              )}
            </ScrollArea.Autosize>
            <Stack gap={4} miw={0} style={{ flex: '1 1 auto' }}>
              {shown && (
                <Text size="xs" c="dimmed" ff="monospace">
                  {shown.path}
                </Text>
              )}
              {shown?.note && (
                <Text size="sm" c="dimmed" data-testid="trust-note">
                  {shown.note}
                </Text>
              )}
              <ScrollArea.Autosize mah={340} type="auto">
                {shown?.text !== undefined ? (
                  <Code block data-testid="trust-code" style={WRAPPED}>
                    {shown.text}
                  </Code>
                ) : (
                  <Text size="sm" c="dimmed">
                    {shown?.missing ?? t('Nothing to show')}
                  </Text>
                )}
              </ScrollArea.Autosize>
            </Stack>
          </Group>
        )}
        {(libraryBricks.length > 0 || runtimes.length > 0) && (
          <Stack gap={4} data-testid="trust-app-parts">
            {libraryBricks.length > 0 && (
              <Text size="sm">
                {t("It also uses the app's own Logic Bricks {bricks}.", {
                  bricks: formatList(libraryBricks.map((id) => displayText(id))),
                })}
              </Text>
            )}
            {runtimes.length > 0 && (
              <Text size="sm">
                {t('Its Logic Bricks run in {runtimes}.', {
                  runtimes: runtimes.map(runtimeText).join('; '),
                })}
              </Text>
            )}
          </Stack>
        )}
        {widgets !== undefined && widgets.length > 0 && (
          <WidgetPackages widgets={widgets} />
        )}
        {missing && (
          <Missing
            runtimes={missing.missingRuntimes}
            bricks={missing.missingBricks}
            when="would"
          />
        )}
        {findings}
        {conflicts}
        {failed && (
          <Alert color="red" title={t("It wasn't trusted")}>
            {failed}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel} disabled={trusting}>
            {t('Cancel')}
          </Button>
          <Button
            ref={trustRef}
            color="orange"
            loading={trusting}
            disabled={reading}
            onClick={onTrust}
          >
            {trustLabel}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function FileGroup({
  title,
  empty,
  files,
  shown,
  changed,
  onChoose,
}: {
  title: string;
  empty?: string;
  files: TrustFile[];
  shown?: TrustFile;
  changed: string[];
  onChoose: (path: string) => void;
}) {
  return (
    <Stack gap={2} mb="sm">
      <Title order={6}>{title}</Title>
      {files.length === 0 && empty && (
        <Text size="sm" c="dimmed">
          {empty}
        </Text>
      )}
      {files.map((file) => (
        <NavLink
          key={file.path}
          label={file.path}
          active={file.path === shown?.path}
          onClick={() => onChoose(file.path)}
          rightSection={
            file.badge !== undefined || isChanged(file, changed) ? (
              <Badge size="xs" color="orange" variant="light">
                {file.badge ?? t('changed')}
              </Badge>
            ) : undefined
          }
          data-testid="trust-file"
          styles={{
            label: { fontFamily: 'var(--mantine-font-family-monospace)' },
          }}
        />
      ))}
    </Stack>
  );
}

const isChanged = ({ id, path }: TrustFile, changed: string[]) =>
  changed.includes(id) || changed.includes(path);

const runtimeText = ({
  id,
  language,
  languageVersion,
  dependencies = [],
}: BundlePreview['runtimes'][number]) => {
  const runtime = language
    ? `${language === 'python' ? 'Python' : language} ${languageVersion ?? ''}`.trim()
    : (id?.name ?? t('a runtime'));
  return dependencies.length > 0
    ? t('{runtime}, with {packages}', {
        runtime,
        packages: formatList(
          dependencies.map(({ name, version }) =>
            version ? `${name} ${version}` : (name ?? '')
          )
        ),
      })
    : runtime;
};
