import { useState } from 'react';
import type { Source } from '@microquant/contracts/sources';

import useOverlayStore from '../../hooks/useOverlayStore.ts';
import {
  kindText,
  mayAllowAgain,
  useSourceChanges,
} from '../workspace-sources.ts';
import { AccessIcon } from './AccessIcon.tsx';
import { SamplesButton, SourceActions } from './SourceActions.tsx';
import { SourceDagboards, SourceSamples } from './SourceDagboards.tsx';
import { SourceFacts } from './SourceFacts.tsx';
import { ListRow, RowDetails, SourceLine } from './SourceLine.tsx';
import { attentionText, isAdded, versionAt } from './source-row.ts';
import { useSourceChange } from './useSourceChange.ts';

/**
 * A source's row: its line, and once clicked, what it says of the source, its actions, and its
 * dagboards, or a default source's samples, once listed.
 */
export function SourceRow({ source }: { source: Source }) {
  const { sources, refresh } = useSourceChanges();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const [opened, setOpened] = useState(false);
  const { failed, busy, change } = useSourceChange(refresh);
  const [listing, setListing] = useState(false);
  const added = isAdded(source);
  const lapsed = mayAllowAgain(source);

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
      />
      <RowDetails shown={opened}>
        <SourceFacts source={source} lapsed={lapsed} failed={failed} />
        {added && sources && (
          <SourceActions
            source={source}
            sources={sources}
            lapsed={lapsed}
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
