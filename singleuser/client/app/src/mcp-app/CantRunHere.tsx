// What the frame shows in place of the app where the client's frame can't run bricks (support.ts):
// why, and the link that opens the call in the app at dagboard.ai, which the client
// opens in the user's browser (ui/open-link), or else a new tab does. It also says whether the
// model has the link. It's plain HTML, since the app and its styles don't start here, in the
// client's theme, which it follows as the client changes it.
import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useState, type MouseEvent } from 'react';
import { useStore } from 'zustand';
import type { HostBridge } from './bridge.ts';
import type { Calls } from './runner.ts';

interface CantRunHereProps {
  calls: Calls;
  /** The client's name, such as Claude. */
  host: string;
  /** The client's theme. */
  theme?: 'light' | 'dark';
  /** Asks the client to open the link. */
  open(url: string): Promise<void>;
}

// What the frame says of a call that went to the user's tab, with the tab's answer when it's an error
const inTabText = (answer: string | undefined): string =>
  answer === undefined
    ? t('It ran in your dagboard.ai tab, on your own workspace.')
    : t('It went to your dagboard.ai tab, on your own workspace. The tab answered: {answer}', { answer });

function CantRunHere({ calls, host, theme, open }: CantRunHereProps) {
  const shown = useStore(calls.store, (state) => state.entries.find((entry) => entry.shown));
  const state = shown?.state;
  const dark = theme === 'dark';
  const style = {
    fontFamily: 'system-ui, sans-serif', padding: '1rem', margin: 0,
    colorScheme: dark ? 'dark' : 'light', background: dark ? '#1a1b1e' : '#fff', color: dark ? '#c1c2c5' : '#1a1b1e',
  };
  if (state?.step !== 'cant-run') {
    return (
      <div style={style} role="status">
        <p>{state?.step === 'not-a-call' ? state.reason : state?.step === 'ran-in-tab' ? inTabText(state.answer) : t('dagboard.ai can’t run here.')}</p>
      </div>
    );
  }
  const opening = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    open(state.link).catch(() => window.open(state.link, '_blank', 'noopener'));
  };
  return (
    <div style={style} role="status" aria-label={t("dagboard.ai can't run here")}>
      <p style={{ margin: '0 0 0.75rem' }}>
        {shown?.call === undefined
          ? t("dagboard.ai can't run here, since {reason}.", { reason: state.reason })
          : t("dagboard.ai can't run “{operation}” here, since {reason}.", { operation: shown.call.operation.title, reason: state.reason })}
      </p>
      <p style={{ margin: '0 0 0.75rem' }}>
        <a href={state.link} target="_blank" rel="noreferrer" onClick={opening} style={{ color: dark ? '#74c0fc' : '#1c7ed6' }}>
          {t('Open it in dagboard.ai')}
        </a>
      </p>
      {shown?.told !== undefined && (
        <p style={{ margin: 0, opacity: 0.7, fontSize: '0.875rem' }}>
          {shown.told.ok ? t('{host} has the link too.', { host }) : t("{host} didn't take the link: {reason}", { host, reason: shown.told.reason })}
        </p>
      )}
    </div>
  );
}

/** CantRunHere for the client that `bridge` connects to: its name, its links, and its theme as it changes. */
export function CantRunFrame({ calls, bridge }: { calls: Calls; bridge: Pick<HostBridge, 'host' | 'context' | 'onContextChanged' | 'openLink'> }) {
  const [context, setContext] = useState(bridge.context());
  useEffect(() => bridge.onContextChanged(setContext), [bridge]);
  return <CantRunHere calls={calls} host={bridge.host.name || t('The AI client')} theme={context.theme} open={(url) => bridge.openLink(url)} />;
}
