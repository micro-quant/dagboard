// Update a source, for a backend with sources, which Settings' Storage opens for the
// dagboards the user added from one source: the backend reads it again, a repo at its ref, with the
// messages of its commits since the one the user trusted, a folder in a cloud drive by the drive's
// id for it, once the user signed in, or the folder the user picks again, and answers what
// the update would change, file by file. The user reviews it in the trust
// dialog, each file as its diff from the workspace's version, a widget's files too, with
// what the scan finds in the bricks and widgets it changes and the outside widget packages
// it installs, and trusting it writes the update. A file the user changed too keeps the user's version. A source added from
// a .zip by an earlier version of the app isn't updated: the modal says so. It reports inline and shows no Iconify
// icon, as the bundles' other dialogs don't.
//
// Its steps, their state and its views are in `update/`, beside it.
import { Modal } from '@mantine/core';
import type { BundleOrigin, Bundles, Sources } from '@microquant/api-core';
import { originName } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../backend/BackendProvider.tsx';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { useFocusReturnOnMount } from '../../hooks/useFocusReturnOnMount.ts';
import { originKey } from './sources.ts';
import { PickAgain } from './update/PickAgain.tsx';
import { ReadingSource } from './update/ReadingSource.tsx';
import { ReviewUpdate } from './update/ReviewUpdate.tsx';
import { SourceCurrent } from './update/SourceCurrent.tsx';
import { useUpdateFlow } from './update/useUpdateFlow.ts';

export function UpdateSourceModal() {
  const { bundles, sources } = useBackend();
  const overlay = useOverlayStore((state) =>
    state.activeOverlay?.type === 'updateSource'
      ? state.activeOverlay
      : undefined
  );
  if (!bundles || !sources || !overlay) return null;
  // Each update the user opens starts afresh
  return (
    <UpdateSource
      key={originKey(overlay.origin)}
      bundles={bundles}
      sources={sources}
      origin={overlay.origin}
      dagboards={overlay.dagboards}
    />
  );
}

function UpdateSource({
  bundles,
  sources,
  origin,
  dagboards,
}: {
  bundles: Bundles;
  sources: Sources;
  origin: BundleOrigin;
  dagboards: string[];
}) {
  const { step, trusting, read, close, trust } = useUpdateFlow({
    bundles,
    sources,
    origin,
    dagboards,
  });

  // Mounted open and gone once closed, so Mantine can't give the focus back itself
  useFocusReturnOnMount();

  if (step.step === 'review') {
    return (
      <ReviewUpdate
        step={step}
        origin={origin}
        dagboards={dagboards}
        trusting={trusting}
        onTrust={() => void trust(step.read)}
        onCancel={close}
      />
    );
  }

  return (
    <Modal
      opened
      onClose={close}
      title={t('Update from {name}', { name: originName(origin) })}
      size="lg"
      closeOnClickOutside={!trusting}
      closeOnEscape={!trusting}
    >
      {step.step === 'reading' && <ReadingSource origin={origin} />}
      {step.step === 'current' && (
        <SourceCurrent
          read={step.read}
          origin={origin}
          trusting={trusting}
          close={close}
          trust={trust}
        />
      )}
      {step.step === 'pick' && (
        <PickAgain
          sources={sources}
          origin={origin}
          failed={step.failed}
          need={step.need}
          read={(reading) => void read(reading)}
        />
      )}
    </Modal>
  );
}
