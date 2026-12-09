// Settings → AI's local AI apps: how to add
// dagboard.ai's MCP server to an AI app on the user's computer, which starts it; the switch that lets
// those apps use this workspace, off by default; where the connection is; the pairing code, the
// first time; and Disconnect. The relay's port isn't the user's to pick: the tab connects on
// DEFAULT_RELAY_PORT only (relay-connection.ts). It says what the browser's own prompt for apps on
// the user's device is about before the tab first connects, which it does only once the user turns
// the switch on and, the first time, enters the code. A page that loaded before this browser turned
// local AI apps on started no connection, so turning the switch on, or finding it on, starts one
// there (started.ts), and its status and the pairing code show without a reload. Until
// `@micro-quant/mcp` is on npm, it says only that local AI apps are coming soon, unless this browser
// turns them on (flags.ts). It offers Claude Desktop's extension first, where the build links one, as
// it installs with no terminal or Node, then the command, for the other apps.
import { Anchor, Button, Code, Group, Stack, Switch, Text, TextInput } from '@mantine/core';
import { DEFAULT_RELAY_PORT, relayUrl } from '@microquant/contracts/mcp-relay';
import { t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { useEffect, useState, type FormEvent } from 'react';
import { APP_CONFIG } from '../config.ts';
import { useRelayState, type RelayConnection, type RelayState } from './relay-connection.ts';
import { localAiStore, useLocalAiSettings, type LocalAiStore } from './settings.ts';
import { startOnPage, useLocalAi as useStartedLocalAi } from './started.ts';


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
        : t(
            'Waiting for the MCP server on port {port}. An AI app starts it. If the browser blocked the connection, allow local network access in its site settings.',
            { port: String(DEFAULT_RELAY_PORT) },
          );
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
          label={t('Pairing code')}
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

function Connection({ store, connection }: { store: LocalAiStore; connection: RelayConnection }) {
  const state = useRelayState(connection);
  return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm" data-testid="local-ai-state" data-state={state.state} c={state.state === 'unpaired' && state.problem !== undefined ? 'red' : undefined}>
        {stateText(state)}
      </Text>
      {state.state === 'unpaired' && <PairingForm connection={connection} />}
      {state.state === 'connected' && (
        <Button size="xs" variant="default" onClick={() => store.set({ on: false })}>
          {t('Disconnect')}
        </Button>
      )}
    </Stack>
  );
}

/** How to add the server to an AI app: Claude Desktop's extension first, where the build links one, then the command. */
function HowToAdd() {
  const command = <Code>{MCP_COMMAND}</Code>;
  const url = APP_CONFIG.mcpExtensionUrl;
  if (url === undefined) {
    return <>{tNodes(
      'Claude Desktop, Claude Code, Cursor and others on this computer. Add dagboard.ai’s MCP server to the app with {command}, turn this on, then enter the pairing code the server prints.',
      { command },
    )}</>;
  }
  return <>{tNodes(
    'Claude Desktop, Claude Code, Cursor and others on this computer. In Claude Desktop, {extension} and open it with Claude Desktop: it needs no terminal. In other apps, add dagboard.ai’s MCP server with {command}. Then turn this on, and enter the pairing code the server prints.',
    {
      command,
      extension: (
        <Anchor href={url} size="xs" data-testid="local-ai-extension">
          {t('download the extension')}
        </Anchor>
      ),
    },
  )}</>;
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
  return (
    <SettingsGroup>
      <Stack gap="sm" data-testid="local-ai">
        <div>
          <Text size="sm" fw={600}>
            {t('Local AI apps')}
          </Text>
          <Text size="xs" c="dimmed" mt={2}>
            <HowToAdd />
          </Text>
        </div>
        <Switch
          label={t('Let local AI apps use this workspace')}
          description={t(
            'Connects only to {url}. The browser may ask to let dagboard.ai reach devices on the local network: allow it. Only this server is reached.',
            { url: relayUrl(DEFAULT_RELAY_PORT) },
          )}
          checked={on}
          onChange={(event) => store.set({ on: event.currentTarget.checked })}
        />
        {on && connection !== undefined && <Connection store={store} connection={connection} />}
      </Stack>
    </SettingsGroup>
  );
}
