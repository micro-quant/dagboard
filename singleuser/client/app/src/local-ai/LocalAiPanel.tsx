// The tab's panel of a connected AI app's calls: while the relay of dagboard.ai's MCP server, or the
// hosted relay, has the tab, and once the app has made a call, the call panel of the AI client's frame
// (mcp-app/CallPanel.tsx) shows at the bottom right, headed with the connection, its Disconnect,
// which turns the setting off, and Close, with the calls the app made, and the writes to confirm.
// With no call to show, it stays out of the way: the sidebar's foot says the app is connected
// (shell-slots.ts). Close hides it until the next call, and so does the panel itself a few seconds
// after the calls are done, unless the user is reading it, so it doesn't stay over the page. A call
// that waits for the user always shows.
import { t } from '@microquant/model/core/i18n/locale';
import { ActionIcon, Button, Tooltip } from '@mantine/core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { CallPanel } from '../mcp-app/CallPanel.tsx';
import type { LocalAi } from './local-ai.ts';
import { IDLE_CONNECTION, useRelayState } from './relay-connection.ts';

/** What the panel calls the AI app, which the relay doesn't name. */
const aiApp = () => t('Your AI app');

/** How long the panel stays once the calls are done, in ms. */
export const SHOWN_AFTER_CALLS = 8000;

/** A call still running or waiting, which keeps the panel up. */
const busy = (step: string) => step === 'waiting' || step === 'running' || step === 'confirm' || step === 'pick';

export function LocalAiPanel({ localAi: { connection, calls, settings, remote } }: { localAi: LocalAi }) {
  const local = useRelayState(connection).state === 'connected';
  const internet = useRelayState(remote?.connection ?? IDLE_CONNECTION).state === 'connected';
  const connected = local || internet;
  const entries = useStore(calls.store, (state) => state.entries);
  // The latest call when the user closed the panel
  const [closedAt, setClosedAt] = useState<number>();
  const latest = entries.at(-1)?.key;
  const asks = entries.some((entry) => entry.state.step === 'confirm' || entry.state.step === 'pick');
  const done = entries.every((entry) => !busy(entry.state.step));
  // Whether the pointer or the focus is in the panel, which a closed panel can't tell, so it lets go
  const [held, setHeld] = useState(false);
  const close = (key: number) => {
    setClosedAt(key);
    setHeld(false);
  };
  useEffect(() => {
    if (!connected || latest === undefined || latest === closedAt || !done || held) {
      return undefined;
    }
    const timer = setTimeout(() => close(latest), SHOWN_AFTER_CALLS);
    return () => clearTimeout(timer);
  }, [connected, latest, closedAt, done, held]);
  // A drop stops the calls, and their prompts with them
  if (!connected || latest === undefined || (latest === closedAt && !asks)) {
    return null;
  }
  return (
    <CallPanel
      calls={calls}
      host={aiApp()}
      corner="right"
      title={t('AI app connected')}
      onHeld={setHeld}
      actions={
        <>
          <Button
            size="compact-xs"
            variant="subtle"
            onClick={() => {
              if (local) settings.set({ on: false });
              if (internet) remote?.settings.set({ on: false });
            }}
          >
            {t('Disconnect')}
          </Button>
          {!asks && (
            <Tooltip label={t('Close until the next call')}>
              <ActionIcon aria-label={t('Close')} onClick={() => close(latest)}>
                <CustomIconWrapper icon="tabler:x" />
              </ActionIcon>
            </Tooltip>
          )}
        </>
      }
    />
  );
}
