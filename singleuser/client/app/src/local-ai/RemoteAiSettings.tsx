// Settings → AI's AI apps on the internet, such as Claude on the web, on the phone and in Claude
// Desktop, which run in their maker's cloud and so can't reach an MCP server on the user's
// computer, as three numbered steps: the switch that lets them use this workspace through
// dagboard.ai's hosted relay, off by default, with where the connection is under it; the MCP URL to
// add in the AI app as a custom connector, with Copy and New URL, which makes a new key and so ends
// the old URL; and a button that opens Claude's own page of connectors, with the two choices to make
// there. The URL holds the tab's key, so it says that whoever has it can use the workspace while the
// tab is connected, with each change confirmed here. A page that started no local AI apps starts
// them once the switch is on, as Local AI apps do (LocalAiSettings.tsx).
import { Anchor, Stack, Switch } from '@mantine/core';
import { hostedMcpUrl } from '@microquant/contracts/mcp-relay';
import { t } from '@microquant/model/core/i18n/locale';
import { SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { useEffect, useState } from 'react';
import { SITE_PAGES } from '../site-pages.ts';
import { RELAY_ORIGIN } from './relay-origin.ts';
import { IDLE_CONNECTION, newRelayKey, useRelayState, type RelayConnection, type RelayState } from './relay-connection.ts';
import { remoteAiStore, useLocalAiSettings, type LocalAiStore } from './settings.ts';
import { startOnPage, useLocalAi } from './started.ts';
import { CopyField, GuideLink, Hint, OpenButton, StatusLine, Step, Steps, type Tone } from './setup-steps.tsx';

/** The tone of the connection's dot. */
function stateTone(state: RelayState): Tone {
  if (state.state === 'connected') return 'ok';
  return state.state === 'waiting' ? 'warn' : 'busy';
}

/** What the part says of the connection. */
function stateText(state: RelayState, host: string): string {
  switch (state.state) {
    case 'off':
      return t('Off.');
    case 'unpaired':
    case 'connecting':
      return t('Connecting…');
    case 'connected':
      return t('Connected to {host}. Keep this tab open.', { host });
    case 'waiting':
      return state.busy
        ? t('Another dagboard.ai tab in this browser is connected. This tab connects once it isn’t.')
        : t('Can’t reach {host}. Trying again.', { host });
  }
}

/** Claude's own page of connectors, where Add custom connector is. */
export const CLAUDE_CONNECTORS = 'https://claude.ai/customize/connectors';

/** The docs' step-by-step guide to Claude on the web, on the phone and in Claude Desktop. */
const GUIDE = `${SITE_PAGES.docs('claude')}#claude-on-the-web-on-your-phone-or-in-claude-desktop`;

/** How the connection is doing, under the switch, once it's on. */
function ConnectionState({ connection, origin }: { connection?: RelayConnection; origin: string }) {
  const state = useRelayState(connection ?? IDLE_CONNECTION);
  return (
    <StatusLine tone={stateTone(state)} testId="remote-ai-state" state={state.state}>
      {stateText(state, new URL(origin).host)}
    </StatusLine>
  );
}

/** The MCP URL, with Copy and New URL, once the switch is on: the URL holds the tab's key, so a new one ends the old. */
function ConnectorUrl({ store, origin }: { store: LocalAiStore; origin: string }) {
  const { token } = useLocalAiSettings(store);
  if (token === undefined) {
    return null;
  }
  return (
    <>
      <CopyField value={hostedMcpUrl(token, origin)} label={t('Connector URL')} testId="remote-ai-url" />
      <Hint>
        {t('Keep it private: anyone with it can use your workspace while this tab is connected.')}{' '}
        <Anchor component="button" type="button" size="xs" onClick={() => store.set({ token: newRelayKey() })} data-testid="remote-ai-new-url">
          {t('New URL')}
        </Anchor>
      </Hint>
    </>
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
      <Stack gap="md" data-testid="remote-ai">
        <Steps>
          <Step n={1} title={t('Turn on the connection')} done={on}>
            <Switch
              label={t('Let AI apps on the internet use this workspace')}
              description={t('Connects to {host} while this tab is open. Changes need your confirmation here.', { host: new URL(origin).host })}
              checked={on}
              onChange={(event) => store.set({ on: event.currentTarget.checked })}
              data-testid="remote-ai-switch"
            />
            {on && <ConnectionState {...(connection !== undefined && { connection })} origin={origin} />}
          </Step>
          <Step n={2} title={t('Copy your connector URL')} waiting={!on}>
            {on && <ConnectorUrl store={store} origin={origin} />}
          </Step>
          <Step n={3} title={t('Add it in Claude')} waiting={!on}>
            <OpenButton href={CLAUDE_CONNECTORS} testId="remote-ai-claude">
              {t('Open Claude’s connectors')}
            </OpenButton>
            <Hint>{t('Choose Add, then Add custom connector. Paste the URL and pick No sign-in.')}</Hint>
          </Step>
        </Steps>
        <GuideLink href={GUIDE} />
      </Stack>
    </SettingsGroup>
  );
}
