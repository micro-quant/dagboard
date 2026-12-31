// Settings → AI's local AI apps, as three numbered steps: adding dagboard.ai's MCP server to an AI
// app on the user's computer, which starts it, with a choice of app and, for each, the shortest way
// there: Claude Desktop's extension to download, where the build links one, as it installs with no
// terminal or Node; Claude Code's command to copy; Cursor's and VS Code's own links that add a
// server; and the command for any other app. Then the switch that lets those apps use this
// workspace, off by default, and the pairing code, the first time, with where the connection is and
// Disconnect. The relay's port isn't the user's to pick: the tab connects on DEFAULT_RELAY_PORT only
// (relay-connection.ts). It says what the browser's own prompt for apps on the user's device is
// about before the tab first connects, which it does only once the user turns the switch on and, the
// first time, enters the code. A page that loaded before this browser turned local AI apps on
// started no connection, so turning the switch on, or finding it on, starts one there (started.ts),
// and its status and the pairing code show without a reload. Until `@micro-quant/mcp` is on npm,
// Settings → AI doesn't offer them, unless this browser turns them on (flags.ts).
import { Button, Chip, Code, Group, Stack, Switch, TextInput } from '@mantine/core';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { DEFAULT_RELAY_PORT, relayUrl } from '@microquant/contracts/mcp-relay';
import { t } from '@microquant/model/core/i18n/locale';
import { SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { useEffect, useState, type FormEvent } from 'react';
import { APP_CONFIG } from '../config.ts';
import { SITE_PAGES } from '../site-pages.ts';
import { IDLE_CONNECTION, useRelayState, type RelayConnection, type RelayState } from './relay-connection.ts';
import { localAiStore, useLocalAiSettings, type LocalAiStore } from './settings.ts';
import { startOnPage, useLocalAi as useStartedLocalAi } from './started.ts';
import { CopyField, GuideLink, Hint, OpenButton, StatusLine, Step, Steps, type Tone } from './setup-steps.tsx';


/** The command that runs dagboard.ai's MCP server, which an AI app adds. */
const MCP_COMMAND = 'npx -y @micro-quant/mcp';

/** What the part says of the connection. */
function stateText(state: RelayState): string {
  switch (state.state) {
    case 'off':
      return t('Off.');
    case 'unpaired':
      return state.problem ?? t('Enter the pairing code that the MCP server printed.');
    case 'connecting':
      return state.pairing ? t('Pairing…') : t('Connecting…');
    case 'connected':
      return t('Connected. Changes need your confirmation.');
    case 'waiting':
      return state.busy
        ? t('Another dagboard.ai tab is connected. This tab connects once it isn’t.')
        : t('Waiting for the MCP server, which your AI app starts. If the browser blocked it, allow local network access in the site’s settings.');
  }
}

function PairingForm({ connection }: { connection: RelayConnection }) {
  const [code, setCode] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    connection.pair(code);
    setCode('');
  };
  return (
    <form onSubmit={submit}>
      <Group gap="xs" align="flex-end">
        <TextInput
          aria-label={t('Pairing code')}
          placeholder={t('Such as {code}', { code: '7K2Q-M9XD' })}
          autoComplete="off"
          spellCheck={false}
          value={code}
          onChange={(event) => setCode(event.currentTarget.value)}
        />
        <Button type="submit" size="sm" disabled={code.trim() === ''}>
          {t('Pair')}
        </Button>
      </Group>
    </form>
  );
}

/** The tone of the connection's dot. */
function stateTone(state: RelayState): Tone {
  switch (state.state) {
    case 'connected':
      return 'ok';
    case 'unpaired':
      return state.problem === undefined ? 'busy' : 'error';
    case 'waiting':
      return 'warn';
    default:
      return 'busy';
  }
}

function Connection({ store, connection }: { store: LocalAiStore; connection: RelayConnection }) {
  const state = useRelayState(connection);
  return (
    <Stack gap="xs" align="flex-start">
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <StatusLine tone={stateTone(state)} testId="local-ai-state" state={state.state}>
          {stateText(state)}
        </StatusLine>
        {state.state === 'connected' && (
          <Button size="compact-xs" variant="subtle" mt={6} onClick={() => store.set({ on: false })}>
            {t('Disconnect')}
          </Button>
        )}
      </Group>
      {state.state === 'unpaired' && <PairingForm connection={connection} />}
    </Stack>
  );
}

/** The name the AI apps give dagboard.ai's MCP server, as the docs' Claude Code command does. */
const SERVER_NAME = 'dagboard-ai';

/** The command that adds the server to Claude Code. */
const CLAUDE_CODE_COMMAND = `claude mcp add ${SERVER_NAME} -- ${MCP_COMMAND}`;

/** The server's entry in an AI app's MCP settings. */
const SERVER_CONFIG = { command: 'npx', args: ['-y', '@micro-quant/mcp'] };

/** Cursor's link that adds an MCP server: its name and its entry, in base 64. */
export const CURSOR_LINK = `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${btoa(JSON.stringify(SERVER_CONFIG))}`;

/** VS Code's link that adds an MCP server: its entry with its name, as JSON. */
export const VS_CODE_LINK = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: SERVER_NAME, ...SERVER_CONFIG }))}`;

/** The docs' step-by-step guide to the AI apps on this computer. */
const GUIDE = `${SITE_PAGES.docs('assistant')}#from-an-ai-app`;

/** The AI apps that the first step has a tab for, Claude Desktop first, where the build links its extension. */
type AppId = 'claude-desktop' | 'claude-code' | 'cursor' | 'vs-code' | 'other';

function appsOffered(): { value: AppId; label: string }[] {
  return [
    ...(APP_CONFIG.mcpExtensionUrl === undefined ? [] : [{ value: 'claude-desktop' as const, label: 'Claude Desktop' }]),
    { value: 'claude-code', label: 'Claude Code' },
    { value: 'cursor', label: 'Cursor' },
    { value: 'vs-code', label: 'VS Code' },
    { value: 'other', label: t('Other') },
  ];
}

/** How to add the server to the AI app picked: a download, a link that opens the app, or a command to copy. */
function AddToApp({ app }: { app: AppId }) {
  switch (app) {
    case 'claude-desktop':
      return (
        <>
          <OpenButton href={APP_CONFIG.mcpExtensionUrl!} download testId="local-ai-extension">
            {t('Download the extension')}
          </OpenButton>
          <Hint>{t('Open the file to install it in Claude Desktop. No terminal needed.')}</Hint>
        </>
      );
    case 'claude-code':
      return (
        <>
          <CopyField value={CLAUDE_CODE_COMMAND} label={t('Command')} mono />
          <Hint>{t('Run it in a terminal. Needs Node 20 or later.')}</Hint>
        </>
      );
    case 'cursor':
      return (
        <>
          <OpenButton href={CURSOR_LINK}>{t('Add to Cursor')}</OpenButton>
          <Hint>{t('Needs Node 20 or later.')}</Hint>
        </>
      );
    case 'vs-code':
      return (
        <>
          <OpenButton href={VS_CODE_LINK}>{t('Add to VS Code')}</OpenButton>
          <Hint>{t('Needs Node 20 or later.')}</Hint>
        </>
      );
    case 'other':
      return (
        <>
          <CopyField value={MCP_COMMAND} label={t('Command')} mono />
          <Hint>{t('Add it as a new MCP server in your AI app’s settings. Needs Node 20 or later.')}</Hint>
        </>
      );
  }
}

/** Where the pairing code is: the server prints it as it starts. */
function WhereTheCodeIs() {
  return (
    <Hint>
      {tNodes('Once per computer. The server prints the code when it starts: to see it, run {command} in a terminal.', {
        command: <Code fz={11}>{MCP_COMMAND}</Code>,
      })}
    </Hint>
  );
}

/** The first step: a tab for each AI app, and how to add the server to it. */
function AddServer() {
  const apps = appsOffered();
  const [app, setApp] = useState<AppId>(apps[0]!.value);
  return (
    <Stack gap={8}>
      {/* Chips, which wrap on a phone, as a row of tabs wouldn't */}
      <Chip.Group value={app} onChange={(value) => setApp(value as AppId)}>
        <Group gap={6} role="radiogroup" aria-label={t('Your AI app')}>
          {apps.map(({ value, label }) => (
            <Chip key={value} value={value} size="xs" variant="light" icon={null} data-app={value}>
              {label}
            </Chip>
          ))}
        </Group>
      </Chip.Group>
      <div>
        <AddToApp app={app} />
      </div>
    </Stack>
  );
}

/**
 * The settings of the local AI apps started on this page, or else this browser's, with no
 * connection, until the switch is on, when they start, with these settings.
 */
function useLocalAi(): { store: LocalAiStore; connection?: RelayConnection } {
  const started = useStartedLocalAi();
  const [fallback] = useState(() => (started === undefined ? localAiStore() : undefined));
  const store = started?.settings ?? fallback!;
  const { on } = useLocalAiSettings(store);
  useEffect(() => {
    if (on && started === undefined) {
      // Nothing shows if it can't load
      startOnPage(store)?.catch(() => undefined);
    }
  }, [on, started, store]);
  return started === undefined ? { store } : { store: started.settings, connection: started.connection };
}

/**
 * Local AI apps: Claude Desktop, Claude Code, Cursor or VS Code on this computer, which use the
 * workspace while the switch is on and this tab is open, reading without a prompt and writing once
 * the user confirms each change here. Settings → AI shows them only once the server is on npm.
 */
export function LocalAiSettings() {
  const { store, connection } = useLocalAi();
  const { on } = useLocalAiSettings(store);
  const connected = useRelayState(connection ?? IDLE_CONNECTION).state === 'connected';
  return (
    <SettingsGroup>
      <Stack gap="md" data-testid="local-ai">
        <Steps>
          <Step n={1} title={t('Add dagboard.ai to your AI app')}>
            <AddServer />
          </Step>
          <Step n={2} title={t('Turn on the connection')} done={on}>
            <Switch
              label={t('Let local AI apps use this workspace')}
              description={t('Connects only to {url}. If the browser asks to reach devices on your network, allow it.', { url: relayUrl(DEFAULT_RELAY_PORT) })}
              checked={on}
              onChange={(event) => store.set({ on: event.currentTarget.checked })}
            />
          </Step>
          <Step n={3} title={t('Pair this tab')} waiting={!on} done={connected}>
            {on && connection !== undefined && <Connection store={store} connection={connection} />}
            {!connected && <WhereTheCodeIs />}
          </Step>
        </Steps>
        <GuideLink href={GUIDE} />
      </Stack>
    </SettingsGroup>
  );
}
