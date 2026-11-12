// Add a source, which Settings' Sources opens: one choice of where the source is, from a
// dropdown of the places the backend can add, as Settings' Storage offers them (source-places.ts),
// each asking only what it needs, then the source's title, and its name, which its bricks' ids start
// with. A published source, such as a repo, is named by its URI, so the dialog asks for no name. The
// user doesn't choose the access: the backend finds it from the place, read-write where the
// app may write there, as in a folder the user may change, or a repo's branch the user's token may
// push to, else read-only, as a folder someone else shared is, and Sources shows which. The modal reports inline and
// shows no Iconify icon, as the bundles' modals don't. Closing it, or adding the source, goes back
// to Settings' Sources.
//
// A source is a dagboard workspace already: the backend refuses a repo of plain code or an empty
// folder, which the dialog says in the user's language. Before it adds one, the dialog asks the
// backend for its preview, and where the source's environment differs from the workspace's, its
// Python release and packages, or what its R libraries require, it shows how, and proposes the
// backend's fix: updating the workspace to the app's release, which the environment update's
// check and confirmation follow. The user may add it as it is too, warned that its Logic Bricks
// may fail.
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Modal, Stack, Text } from '@mantine/core';
import type { WorkspaceSources } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import useOverlayStore from '../hooks/useOverlayStore.ts';
import { openSettings } from '../user-settings/openSettings.ts';
import { AddFailure } from './add-source/AddFailure.tsx';
import { EnvironmentPreview } from './add-source/EnvironmentPreview.tsx';
import { NoSourcePlaces } from './add-source/NoSourcePlaces.tsx';
import { PlaceStep } from './add-source/PlaceStep.tsx';
import { SourceDetails } from './add-source/SourceDetails.tsx';
import { useAddSource } from './add-source/useAddSource.ts';
import { useSourceChanges } from './workspace-sources.ts';

export { differenceLines } from './add-source/difference-lines.ts';

export function AddSourceDialog() {
  const { sources } = useSourceChanges();
  const opened = useOverlayStore(
    (state) => state.activeOverlay?.type === 'addWorkspaceSource'
  );
  // Each opening starts afresh
  const [opening, setOpening] = useState(0);

  if (!sources) return null;
  // Back to Settings' Sources, which lists the source added
  const close = () => {
    openSettings('sources');
    setOpening((n) => n + 1);
  };

  return (
    <Modal opened={opened} onClose={close} title={t('Add a source')} size="lg">
      <AddSourceSteps key={opening} sources={sources} close={close} />
    </Modal>
  );
}

function AddSourceSteps({
  sources,
  close,
}: {
  sources: WorkspaceSources;
  close: () => void;
}) {
  const steps = useAddSource(sources, close);
  const { place, shown } = steps;
  const addButton = useRef<HTMLButtonElement>(null);
  // The form comes back in place of the preview, whose Back goes with it
  const back = () => {
    flushSync(steps.back);
    addButton.current?.focus();
  };

  if (place === undefined) {
    return (
      <NoSourcePlaces
        reading={steps.listed === undefined}
        kinds={steps.kinds}
        canPickFolder={Boolean(sources.pickFolder)}
      />
    );
  }

  return (
    <Stack>
      <Text size="sm">
        {t(
          "A source adds Logic Bricks and dagboards from another place, and leaves them there. Its dagboards use its own bricks and the app's libraries."
        )}
      </Text>
      <PlaceStep
        places={steps.places}
        place={place}
        sources={sources}
        onPick={steps.pick}
        onRequest={steps.choose}
      />
      {steps.failed && <AddFailure lines={steps.failed} />}
      {shown ? (
        <EnvironmentPreview
          preview={shown.preview}
          adding={steps.adding}
          back={back}
          confirm={(update, addPackages) =>
            void steps.confirm(update, addPackages)
          }
        />
      ) : (
        <SourceDetails
          request={steps.request}
          published={steps.published}
          title={steps.title}
          onTitle={steps.setTitle}
          name={steps.name}
          onName={steps.setName}
          nameError={steps.nameError}
          adding={steps.adding}
          onAdd={() => void steps.add()}
          addRef={addButton}
        />
      )}
    </Stack>
  );
}
