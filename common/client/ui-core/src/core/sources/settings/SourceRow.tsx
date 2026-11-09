import { useEffect, useRef, useState } from 'react';
import type { Source } from '@microquant/contracts/sources';

import { useBackend } from '../../backend/BackendProvider.tsx';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import {
  kindText,
  mayAllowAccess,
  mayAllowAgain,
  useSourceChanges,
} from '../workspace-sources.ts';
import { AccessIcon } from './AccessIcon.tsx';
import { SamplesButton, SourceActions } from './SourceActions.tsx';
import { SourceDagboards, SourceSamples } from './SourceDagboards.tsx';
import { SourceFacts } from './SourceFacts.tsx';
import { SourceToken } from './SourceToken.tsx';
import { ListRow, RowDetails, SourceLine } from './SourceLine.tsx';
import { attentionText, isAdded, versionAt } from './source-row.ts';
import { useSourceChange } from './useSourceChange.ts';

/**
 * A source's row: its line, and once clicked, what it says of the source, its actions, and its
 * dagboards, or a default source's samples, once listed.
 */
export function SourceRow({ source }: { source: Source }) {
  const { sources, refresh } = useSourceChanges();
  const { hostTokens } = useBackend();
  const askToken = source.status.askToken;
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const [opened, setOpened] = useState(false);
  const { failed, busy, change } = useSourceChange(refresh);
  const [listing, setListing] = useState(false);
  const added = isAdded(source);
  const lapsed = mayAllowAgain(source);
  // A read-only folder the browser asks again for before the app may read it, as after a reload
  const unread = !lapsed && mayAllowAccess(source);
  const lineRef = useRef<HTMLButtonElement>(null);
  // Allow writing goes once the browser lets the app write again, as Allow access does once it lets
  // the app read again, Sign in once the app reads the drive's folder again, and the token field once
  // the app has the token it waited for, and the focus it had falls to the page, so it moves to the
  // row's line, from which Tab reaches the row's actions again
  const asking =
    lapsed ||
    unread ||
    source.status.signIn !== undefined ||
    askToken !== undefined;
  const wasAsking = useRef(asking);
  useEffect(() => {
    const allowed = wasAsking.current && !asking;
    wasAsking.current = asking;
    const active = document.activeElement;
    if (allowed && (active === null || active === document.body)) {
      lineRef.current?.focus();
    }
  }, [asking]);

  return (
    <ListRow data-testid="workspace-source" data-source={source.namespace}>
      <SourceLine
        access={
          <AccessIcon
            access={source.access}
            lapsed={lapsed}
            pushesTo={source.status.pushesTo}
          />
        }
        name={source.title}
        kind={kindText(source.kind)}
        version={versionAt(source)}
        attention={attentionText(source, failed, lapsed)}
        opened={opened}
        onToggle={() => setOpened(!opened)}
        lineRef={lineRef}
      />
      <RowDetails shown={opened}>
        <SourceFacts source={source} lapsed={lapsed} failed={failed} />
        {added && askToken && hostTokens && (
          <SourceToken ask={askToken} busy={busy} change={change} />
        )}
        {added && sources && (
          <SourceActions
            source={source}
            sources={sources}
            lapsed={lapsed}
            unread={unread}
            busy={busy}
            change={change}
            listing={listing}
            onListing={() => setListing(!listing)}
            onCheckUpdates={() =>
              setActiveOverlay({
                type: 'reviewSourceUpdate',
                namespace: source.namespace,
              })
            }
            onRemove={() =>
              setActiveOverlay({
                type: 'removeWorkspaceSource',
                namespace: source.namespace,
              })
            }
          />
        )}
        {source.kind === 'default' && (source.samples?.length ?? 0) > 0 && (
          <SamplesButton
            listing={listing}
            onListing={() => setListing(!listing)}
          />
        )}
        {listing &&
          (source.kind === 'default' ? (
            <SourceSamples source={source} />
          ) : (
            <SourceDagboards source={source} />
          ))}
      </RowDetails>
    </ListRow>
  );
}
