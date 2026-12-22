// Settings → AI's AI apps on the internet, such as Claude on the web, on the phone and in Claude
// Desktop, which run in their maker's cloud and so can't reach an MCP server on the user's
// computer: the switch that lets them use this workspace through dagboard.ai's hosted relay, off
// by default; once it's on, the MCP URL to add in the AI app as a custom connector, with Copy, how
// to add it, where the connection is, and New URL, which makes a new key and so ends the old URL.
// The URL holds the tab's key, so it says that whoever has it can use the workspace while the tab
// is connected, with each change confirmed here. A page that started no local AI apps starts them
// once the switch is on, as Local AI apps do (LocalAiSettings.tsx).
import { Button, CopyButton, Group, Stack, Switch, Text, TextInput } from '@mantine/core';
import { hostedMcpUrl } from '@microquant/contracts/mcp-relay';
import { t } from '@microquant/model/core/i18n/locale';
import { SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { useEffect, useState } from 'react';
import { RELAY_ORIGIN } from './relay-origin.ts';
import { IDLE_CONNECTION, newRelayKey, useRelayState, type RelayConnection, type RelayState } from './relay-connection.ts';
import { remoteAiStore, useLocalAiSettings, type LocalAiStore } from './settings.ts';
import { startOnPage, useLocalAi } from './started.ts';

/** What the part says of the connection. */
function stateText(state: RelayState, host: string): string {
  switch (state.state) {
    case 'off':
      return t('Off.');
    case 'unpaired':
    case 'connecting':
      return t('Connecting…');
    case 'connected':
      return t('Connected to {host}. Keep this tab open while you use dagboard.ai from your AI app. Changes need your confirmation here.', { host });
    case 'waiting':
      return state.busy
        ? t('Another dagboard.ai tab in this browser is connected. This tab connects once it isn’t.')
        : t('Can’t reach {host}. Trying again.', { host });
  }
}

/** The MCP URL, with Copy and New URL, and the connection's state. */
function Connector({ store, connection, origin }: { store: LocalAiStore; connection?: RelayConnection; origin: string }) {
  const { token } = useLocalAiSettings(store);
  const state = useRelayState(connection ?? IDLE_CONNECTION);
  const host = new URL(origin).host;
  if (token === undefined) {
    return null;
  }
  const url = hostedMcpUrl(token, origin);
  return (
    <Stack gap="xs" align="stretch">
      <Group gap="xs" align="flex-end" wrap="nowrap">
        <TextInput
          label={t('Connector URL')}
          value={url}
          readOnly
          spellCheck={false}
          onFocus={(event) => event.currentTarget.select()}
          style={{ flex: 1, minWidth: 0 }}
          data-testid="remote-ai-url"
        />
        <CopyButton value={url}>
          {({ copied, copy }) => (
            <Button size="sm" variant="default" onClick={copy}>
              {copied ? t('Copied') : t('Copy')}
            </Button>
          )}
        </CopyButton>
      </Group>
      <Text size="xs" c="dimmed">
        {t(
          'In Claude, open Connectors, which your Claude app shows under Plugins, Customize or Settings. Choose Add, then Add custom connector, name it dagboard.ai, paste this URL, pick No sign-in, and add it. Claude on the web, on your phone and in Claude Desktop then use this workspace while this tab is open.',
        )}
      </Text>
      <Text size="xs" c="dimmed">
        {t('Anyone with this URL can use your workspace while this tab is connected, so keep it private. A new URL ends this one.')}
      </Text>
      <Text size="sm" data-testid="remote-ai-state" data-state={state.state}>
        {stateText(state, host)}
      </Text>
      <Group gap="xs">
        <Button size="xs" variant="default" onClick={() => store.set({ token: newRelayKey() })} data-testid="remote-ai-new-url">
          {t('New URL')}
        </Button>
      </Group>
    </Stack>
  );
}

/**
 * The settings of AI apps on the internet started on this page, or else this browser's, with no
 * connection, until the switch is on, when they start.
 */
function useRemoteAi(): { store: LocalAiStore; connection?: RelayConnection } {
  const started = useLocalAi();
  const [fallback] = useState(() => (started?.remote === undefined ? remoteAiStore() : undefined));
  const store = started?.remote?.settings ?? fallback!;
  const { on } = useLocalAiSettings(store);
  useEffect(() => {
    if (on && started === undefined) {
      // Nothing shows if it can't load
      startOnPage()?.catch(() => undefined);
    }
  }, [on, started]);
  return started?.remote === undefined ? { store } : { store: started.remote.settings, connection: started.remote.connection };
}

/**
 * AI apps on the internet: Claude on the web, on the phone and in Claude Desktop, and other apps
 * that add an MCP server by its URL, which use the workspace through dagboard.ai's hosted relay
 * while the switch is on and this tab is open. None where the build names no hosted relay.
 */
export function RemoteAiSettings({ origin = RELAY_ORIGIN }: { origin?: string | null }) {
  const { store, connection } = useRemoteAi();
  const { on } = useLocalAiSettings(store);
  if (origin === null) {
    return null;
  }
  return (
    <SettingsGroup>
      <Stack gap="sm" data-testid="remote-ai">
        <div>
          <Text size="sm" fw={600}>
            {t('AI apps on the internet')}
          </Text>
          <Text size="xs" c="dimmed" mt={2}>
            {t('Claude on the web, on your phone and in Claude Desktop, and other AI apps that add a connector by its URL. They reach this tab through dagboard.ai’s relay, which passes their calls on and keeps nothing.')}
          </Text>
        </div>
        <Switch
          label={t('Let AI apps on the internet use this workspace')}
          description={t('Connects to {host}, and makes the URL that you add in your AI app.', { host: new URL(origin).host })}
          checked={on}
          onChange={(event) => store.set({ on: event.currentTarget.checked })}
          data-testid="remote-ai-switch"
        />
        {on && <Connector store={store} {...(connection !== undefined && { connection })} origin={origin} />}
      </Stack>
    </SettingsGroup>
  );
}
