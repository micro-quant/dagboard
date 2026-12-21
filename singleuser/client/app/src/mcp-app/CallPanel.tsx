// The frame's call panel: over the app, at the bottom left, what the AI client's tool
// calls ran, one line each, the latest last, which scroll past a height so the header stays on the
// screen, and show their end, with what the user confirms: a write, with Save or Don't, and Run again
// for a call that ran before. It says when the model has the outcome, or why the client refused
// it, and offers the client's full screen while the app is shown in the conversation. For
// start_import, the user picks the files to import there, or confirms that the data files
// the model passed go in the workspace, and once import_bundle checked the dagboard, the panel
// shows its report. It names the Input or Viz Brick that create_widget makes, before and
// after, since the app has no page of it to open. It says when a call already ran in the user's
// own app tab, and offers Rename it and Delete it for the account's dagboards. That tab shows the same panel for the calls the local server's relay passes
// it, at the bottom right, with the relay's Disconnect in its header (local-ai/LocalAiPanel.tsx).
import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import { ActionIcon, Affix, Button, FileInput, getDefaultZIndex, Group, Loader, Paper, ScrollArea, Spoiler, Stack, Text, Tooltip } from '@mantine/core';
import { ACCOUNT_TOOLS } from '@microquant/contracts/mcp-account';
import { APP_CODE_EXTENSIONS, isSheet, isWorkbook, START_IMPORT } from '@microquant/contracts/mcp-app';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { CORNER_CONTROLS_CLEARANCE, cornerCard } from '@microquant/ui-core/core/overlays/corner-cards.ts';
import { useStore } from 'zustand';
import type { DisplayMode } from './bridge.ts';
import { dataFilesGo, doneSummary, writeSummary } from './calls.ts';
import { pickProblem } from './import-files.ts';
import type { CallEntry, Calls } from './runner.ts';

interface CallPanelProps {
  calls: Calls;
  /** The client's name, such as Claude. */
  host: string;
  /** The mode the client shows the app in, and the other it can. */
  display?: { mode: DisplayMode; other?: DisplayMode; request(mode: DisplayMode): void };
  /** The corner it shows in. Default: the bottom left. */
  corner?: 'left' | 'right';
  /** Its header. Default: From, and the client's name. */
  title?: string;
  /** Beside the header's buttons, such as the relay's Disconnect. */
  actions?: ReactNode;
  /** Told whether the pointer or the focus is in the panel, as the user reads it. */
  onHeld?: (held: boolean) => void;
  /** Whether the calls are hidden, under its header, for a panel that hides them itself. Default: the panel's own state, which its chevron sets. */
  hidden?: boolean;
  /** Told when the user hides or shows the calls with the chevron. */
  onHiddenChange?: (hidden: boolean) => void;
}

function Status({ entry, host }: { entry: CallEntry; host: string }) {
  const { state, told } = entry;
  switch (state.step) {
    case 'waiting':
      return <Text size="sm" c="dimmed">{t("Waiting for {host}'s call…", { host })}</Text>;
    case 'confirm':
      return <Text size="sm">{writeSummary(entry.call!)}</Text>;
    case 'pick':
      return <Text size="sm">{t("Pick the notebook, Python module, project's zip, Excel workbook or CSV file to import, and the data files it reads.")}</Text>;
    case 'running':
      return (
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="sm" c="dimmed">{t('Running in your browser…')}</Text>
        </Group>
      );
    case 'declined':
      return <Text size="sm" c="dimmed">{t("You declined it, so it didn't run.")}</Text>;
    case 'ran-before':
      return <Text size="sm" c="dimmed">{t('It ran earlier in this conversation.')}</Text>;
    case 'ran-in-tab':
      return state.answer === undefined
        ? <Text size="sm" c="dimmed">{t("It ran in your dagboard.ai tab, on your own workspace, so it didn't run here.")}</Text>
        : <Text size="sm" c="dimmed">{t("It went to your dagboard.ai tab, on your own workspace, so it didn't run here. The tab answered: {answer}", { answer: state.answer })}</Text>;
    case 'cancelled':
      return (
        <Text size="sm" c="dimmed">
          {state.why === 'timeout'
            ? t("It took too long, so dagboard.ai's MCP server stopped it.")
            : state.why === 'disconnected'
              ? t('The tab disconnected, so it stopped.')
              : t('{host} stopped it.', { host })}
        </Text>
      );
    case 'not-a-call':
      return <Text size="sm" c="red">{state.reason}</Text>;
    case 'cant-run':
      return (
        <Text size="sm" c="red">
          {t("dagboard.ai can't run here, since {reason}.", { reason: state.reason })}{' '}
          <a href={state.link} target="_blank" rel="noreferrer">{t('Open it in dagboard.ai')}</a>
        </Text>
      );
    case 'done': {
      const tell = told === undefined
        ? ''
        : ` ${told.ok ? t('{host} has the result.', { host }) : t("{host} didn't take the result: {reason}", { host, reason: told.reason })}`;
      if (state.result.isError) {
        return <Text size="sm" c="red">{state.result.output}{tell}</Text>;
      }
      const { report } = state.result;
      return (
        <>
          {report !== undefined && report.summary !== '' && (
            <Spoiler maxHeight={60} showLabel={t('More')} hideLabel={t('Less')} fz="sm">
              <Text size="sm" data-testid="mcp-report-summary">{report.summary}</Text>
            </Spoiler>
          )}
          <Text size="sm" c="dimmed">{doneSummary(entry.call!, state.result) ?? t('Done.')}{tell}</Text>
        </>
      );
    }
  }
}

// What the button that confirms a call says, by its operation, or else Save it
const confirmLabels = (): Record<string, string> => ({
  create_function: t('Create it'), create_widget: t('Create it'), [START_IMPORT]: t('Start'), [ACCOUNT_TOOLS.rename]: t('Rename it'), [ACCOUNT_TOOLS.delete]: t('Delete it'),
});

function CallLine({ entry, calls, host }: { entry: CallEntry; calls: Calls; host: string }) {
  const title = entry.call?.operation.title ?? t("{host}'s call", { host });
  return (
    <Stack gap={4} data-testid="mcp-call" data-step={entry.state.step}>
      <Text size="sm" fw={600}>{title}</Text>
      <Status entry={entry} host={host} />
      {entry.state.step === 'confirm' && (
        <Group gap="xs">
          <Button size="xs" onClick={() => calls.answer(entry.key, true)}>
            {confirmLabels()[entry.call?.operation.name ?? ''] ?? t('Save it')}
          </Button>
          <Button size="xs" variant="default" onClick={() => calls.answer(entry.key, false)}>
            {t("Don't")}
          </Button>
        </Group>
      )}
      {entry.state.step === 'pick' && <PickFiles entry={entry} calls={calls} />}
      {entry.state.step === 'ran-before' && entry.shown && (
        <Group gap="xs">
          <Button size="xs" variant="default" onClick={() => void calls.again(entry.key)}>
            {t('Run again')}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

// start_import's pick: the code file, then the data files it reads, which Start puts in the workspace
function PickFiles({ entry, calls }: { entry: CallEntry; calls: Calls }) {
  const [code, setCode] = useState<File | null>(null);
  const [data, setData] = useState<File[]>([]);
  // A workbook holds its data, and a CSV file is its data
  const sheet = code !== null && isSheet(code.name);
  const workbook = code !== null && isWorkbook(code.name);
  const files = code === null ? [] : [code, ...data];
  const problem = code === null ? undefined : pickProblem(files);
  return (
    <Stack gap={6}>
      <FileInput
        size="xs"
        label={t('Code')}
        placeholder={t('A .ipynb, .py, .zip, .xlsx, .xlsm or .csv file')}
        accept={APP_CODE_EXTENSIONS.join(',')}
        value={code}
        onChange={(picked) => {
          setCode(picked);
          if (picked !== null && isSheet(picked.name)) {
            setData([]);
          }
        }}
        clearable
      />
      <FileInput
        size="xs"
        label={t('Data files it reads')}
        placeholder={workbook ? t('None: a workbook holds its data') : sheet ? t('None: a CSV file is its data') : t('None')}
        disabled={sheet}
        multiple
        value={data}
        onChange={setData}
        clearable
      />
      {problem !== undefined && <Text size="xs" c="red">{problem}</Text>}
      {problem === undefined && code !== null && data.length > 0 && (
        <Text size="xs" c="dimmed">{t('Start will {files}', { files: dataFilesGo(code.name, data.length) })}</Text>
      )}
      <Group gap="xs">
        <Button size="xs" disabled={code === null || problem !== undefined} onClick={() => calls.pick(entry.key, files)}>
          {t('Start')}
        </Button>
        <Button size="xs" variant="default" onClick={() => calls.pick(entry.key, undefined)}>
          {t("Don't")}
        </Button>
      </Group>
    </Stack>
  );
}

/** The panel's width, in px. */
const PANEL_WIDTH = 320;

/**
 * The screens on which the panel at the bottom left and the notifications at the bottom right, each
 * up to 440 px wide, with the spacing from the edges and between them, would overlap, as in a
 * conversation's column. The notifications show above the panel and would cover it and its buttons,
 * so there the panel lifts them above it, as it does at the bottom right.
 */
const SHARES_THE_BOTTOM = `(max-width: ${PANEL_WIDTH + 440 + 3 * 16}px)`;

/** The most the calls take of the screen's height: past it, they scroll, so the header stays on the screen. */
const CALLS_MAX_HEIGHT = 'min(24rem, calc(100dvh - 7rem))';

// At the bottom right, beside the assistant while it's docked there, so it doesn't cover its prompt,
// and above the controls that float at the page's corner while they show, such as edit mode's +,
// which keep that space clear (corner-cards.ts)
const RIGHT_CORNER = {
  bottom: `max(var(--mantine-spacing-md), var(${CORNER_CONTROLS_CLEARANCE}, 0px))`,
  right: 'calc(var(--mantine-spacing-md) + var(--app-shell-aside-offset, 0px))',
};

// The calls, one line each, the latest last, which scroll past a height. They show their end, where
// the user's action is: as they show, as a call comes, and as the latest call changes, such as when
// a running call turns into a write to confirm, a pick of files or a report, and grows below what
// showed. The list is a component of its own, inside the Affix, since the Affix's portal draws its
// children only once it has mounted itself: the panel's own effect would find no list yet
function CallList({ entries, calls, host }: { entries: CallEntry[]; calls: Calls; host: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const last = entries.at(-1);
  useEffect(() => {
    const list = viewport.current;
    if (list !== null) {
      list.scrollTop = list.scrollHeight;
    }
  }, [last]);
  return (
    <ScrollArea.Autosize mah={CALLS_MAX_HEIGHT} type="auto" offsetScrollbars viewportRef={viewport} mt="xs">
      <Stack gap="sm">
        {entries.map((entry) => (
          <CallLine key={entry.key} entry={entry} calls={calls} host={host} />
        ))}
      </Stack>
    </ScrollArea.Autosize>
  );
}

export function CallPanel({ calls, host, display, corner = 'left', title = t('From {host}', { host }), actions, onHeld, hidden: hiddenFromOwner, onHiddenChange }: CallPanelProps) {
  const entries = useStore(calls.store, (state) => state.entries);
  const [ownHidden, setOwnHidden] = useState(false);
  const hidden = hiddenFromOwner ?? ownHidden;
  const setHidden = (next: boolean) => {
    setOwnHidden(next);
    onHiddenChange?.(next);
  };
  const sharesTheBottom = useMediaQuery(SHARES_THE_BOTTOM);
  // A call that waits for the user always shows
  const asks = entries.some((entry) => entry.state.step === 'confirm' || entry.state.step === 'pick');
  const shownCalls = !hidden || asks;

  return (
    // A call that waits for the user shows above any dialog open then, such as Settings, which
    // would otherwise cover it, since a dialog opened later is drawn above it at the same level
    <Affix position={corner === 'right' ? RIGHT_CORNER : { bottom: 'var(--mantine-spacing-md)', left: 'var(--mantine-spacing-md)' }} {...(asks && { zIndex: getDefaultZIndex('popover') })}>
      {/* At the bottom right, as the notifications are, or beside them on a narrow screen, they show above it */}
      <Paper ref={corner === 'right' || sharesTheBottom ? cornerCard : undefined} withBorder shadow="md" radius="md" p="sm" w={PANEL_WIDTH} maw="calc(100vw - 2 * var(--mantine-spacing-md))" role="status" aria-label={t("dagboard.ai's calls")}
        {...(onHeld !== undefined && {
          onMouseEnter: () => onHeld(true),
          onMouseLeave: () => onHeld(false),
          onFocus: () => onHeld(true),
          onBlur: (event: FocusEvent<HTMLDivElement>) => {
            if (!event.currentTarget.contains(event.relatedTarget)) onHeld(false);
          },
        })}>
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
            {title}
          </Text>
          <Group gap={0} wrap="nowrap">
            {actions}
            {display?.other !== undefined && (
              <Tooltip label={display.other === 'fullscreen' ? t('Full screen') : t("Back in {host}'s conversation", { host })}>
                <ActionIcon
                  aria-label={display.other === 'fullscreen' ? t('Full screen') : t('Exit full screen')}
                  onClick={() => display.request(display.other!)}
                >
                  <CustomIconWrapper icon={display.other === 'fullscreen' ? 'tabler:maximize' : 'tabler:minimize'} />
                </ActionIcon>
              </Tooltip>
            )}
            {!asks && (
              <Tooltip label={hidden ? t('Show the calls') : t('Hide the calls')}>
                <ActionIcon aria-label={hidden ? t('Show the calls') : t('Hide the calls')} onClick={() => setHidden(!hidden)}>
                  <CustomIconWrapper icon={hidden ? 'tabler:chevron-up' : 'tabler:chevron-down'} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        </Group>
        {shownCalls && <CallList entries={entries} calls={calls} host={host} />}
      </Paper>
    </Affix>
  );
}
