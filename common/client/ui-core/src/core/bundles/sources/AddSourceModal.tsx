// Import from a repo or folder (item 3), in one modal, which Settings' Storage opens, for a
// backend with sources: the user opens dagboards and Logic Bricks from a public repo on GitHub or
// GitLab, at its default branch or a branch, tag or commit, from a folder on the device, where
// the browser has a folder picker, or from a folder in a cloud drive the app offers, which
// the user signs in to and chooses in the drive's step (drives.tsx): never from a .zip, whose code
// comes from nowhere it can be traced back to. The backend reads what the app reads of it,
// and it opens untrusted, its dagboard running in a sandbox of its own, until the
// user reviews its code and trusts its author, which imports it. The modal reports inline and shows
// no Iconify icon, as the bundles' other dialogs don't.
// A read can take a while, so a screen reader hears it start from a status region there from the
// start, Cancel goes back to the form, and the focus waits on Cancel while it reads and goes back
// to the button that started the read where the read fails or is cancelled.
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Divider,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
  TextInput,
  VisuallyHidden,
} from '@mantine/core';
import type { SourceDrive, SourceRead, Sources } from '@microquant/api-core';
import { isRef } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../backend/errors.ts';
import useAppRouter from '../../hooks/useAppRouter.tsx';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { useScope } from '../../tenant/TenantProvider.tsx';
import { refocusIfLost, useFocusChecks } from '../../utils/menu-focus.ts';
import { DriveFolderList } from './drives.tsx';
import { openSource, repoInput, SOURCE_LIMIT_TEXT } from './sources.ts';

type Step =
  | { step: 'choose'; failed?: { what: string; message: string } }
  | { step: 'drive'; drive: SourceDrive }
  /** `from` is the test id of the button that started the read, which takes the focus back after it. */
  | { step: 'reading'; what: string; from: string };

const CHOOSE: Step = { step: 'choose' };

// A URL, the same in every language
const EXAMPLE_REMOTE = 'https://github.com/you/dagboards';

export function AddSourceModal() {
  const { sources } = useBackend();
  const opened = useOverlayStore(
    (state) => state.activeOverlay?.type === 'addSource'
  );
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const [step, setStep] = useState<Step>(CHOOSE);
  // Each read starts a flow, and closing ends it: an answer for an earlier flow is dropped
  const flow = useRef(0);

  const close = () => {
    flow.current++;
    setStep(CHOOSE);
    setActiveOverlay(null);
  };

  if (!sources) return null;

  return (
    <Modal opened={opened} onClose={close} title={t('Import from a repo or folder')} size="lg">
      <ReadingStatus step={step} />
      <SourceSteps
        sources={sources}
        step={step}
        setStep={setStep}
        flow={flow}
        close={close}
      />
    </Modal>
  );
}

/** Says the read as it starts, from a polite status region there from the start, so it's said. */
function ReadingStatus({ step }: { step: Step }) {
  const [said, setSaid] = useState('');
  const what = step.step === 'reading' ? step.what : undefined;
  useEffect(() => {
    setSaid(what === undefined ? '' : t('Reading {name}…', { name: what }));
  }, [what]);
  return (
    <VisuallyHidden role="status" data-testid="source-reading-status">
      {said}
    </VisuallyHidden>
  );
}

const inModal = (testId: string) =>
  document.querySelector<HTMLElement>(
    `.mantine-Modal-content [data-testid="${testId}"]`
  );

function SourceSteps({
  sources,
  step,
  setStep,
  flow,
  close,
}: {
  sources: Sources;
  step: Step;
  setStep: (step: Step) => void;
  flow: { current: number };
  close: () => void;
}) {
  const { bundles } = useBackend();
  const scope = useScope();
  const { push } = useAppRouter();
  const keepFocus = useFocusChecks();
  const [url, setUrl] = useState('');
  const [ref, setRef] = useState('');
  const input = repoInput(url);
  const refError =
    ref.trim() !== '' && !isRef(ref.trim())
      ? t("This can't name a branch, tag or commit.")
      : undefined;

  // The button that started the read goes as the read replaces the form, and the focus with it
  const focusLater = (testId: string) =>
    keepFocus(() => refocusIfLost(() => [inModal(testId)]));
  const backToForm = (from: string, failed?: { what: string; message: string }) => {
    setStep(failed ? { step: 'choose', failed } : CHOOSE);
    focusLater(from);
  };

  // Reads the source, and opens it untrusted, once read, unless the user closed the modal or
  // pressed Cancel meanwhile
  const read = async (
    what: string,
    from: string,
    reading: () => Promise<SourceRead | undefined>,
    dagboard?: string
  ) => {
    const current = ++flow.current;
    const inFlow = () => current === flow.current;
    setStep({ step: 'reading', what, from });
    focusLater('source-cancel');
    try {
      const source = await reading();
      if (!inFlow()) return;
      if (source === undefined) {
        backToForm(from);
        return;
      }
      const shown = await openSource(bundles!, source, dagboard);
      if (!inFlow()) return;
      close();
      if (shown !== undefined && scope.links.untrustedPreview) {
        push(scope.links.untrustedPreview(shown));
      }
    } catch (error) {
      if (inFlow()) {
        backToForm(from, { what, message: await rejectionMessage(error) });
      }
    }
  };

  const readRepo = () => {
    if (!input || refError) return;
    const given = ref.trim() || input.ref;
    const what = `${input.repo.host}/${input.repo.path}`;
    void read(
      what,
      'source-open-repo',
      () => sources.readRepo(input.repo, given),
      input.dagboard
    );
  };

  if (step.step === 'reading') {
    const { from } = step;
    return (
      <Stack>
        <Group gap="sm">
          <Loader size="sm" />
          <Text size="sm">{t('Reading {name}…', { name: step.what })}</Text>
        </Group>
        <Group justify="flex-end">
          <Button
            variant="default"
            onClick={() => {
              // The read's answer, when it comes, is dropped
              flow.current++;
              backToForm(from);
            }}
            data-testid="source-cancel"
          >
            {t('Cancel')}
          </Button>
        </Group>
      </Stack>
    );
  }

  if (step.step === 'drive') {
    const { drive } = step;
    return (
      <DriveFolderList
        drive={drive}
        choose={(folder) =>
          void read(
            t('{folder} in {drive}', { folder: folder.name, drive: drive.name }),
            `source-drive-${drive.id}`,
            () => sources.readDrive!(drive.id, folder.id)
          )
        }
        back={() => setStep(CHOOSE)}
      />
    );
  }

  return (
    <Stack>
      <Text size="sm">
        {t(
          "Open dagboards and Logic Bricks from a repo or a folder that holds a workspace as this app writes it. They open apart from your workspace, where their Logic Bricks run in a sandbox that can't reach your workspace, and nothing is kept until you review their code and trust its author. The app reads their code, dagboards and results, and their data files up to {limit} in all.",
          { limit: SOURCE_LIMIT_TEXT }
        )}
      </Text>
      {step.failed && (
        <Alert color="red" title={t("Couldn't open {name}", { name: step.failed.what })}>
          {step.failed.message}
        </Alert>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          readRepo();
        }}
      >
        <Stack gap="xs">
          <TextInput
            label={t('A public repo on GitHub or GitLab')}
            placeholder={EXAMPLE_REMOTE}
            value={url}
            onChange={(event) => setUrl(event.currentTarget.value)}
            error={
              url.trim() !== '' && !input
                ? t(
                    "Paste the repo's URL on GitHub or GitLab, such as {example}, or a link that opens it in the app.",
                    { example: EXAMPLE_REMOTE }
                  )
                : undefined
            }
            data-testid="source-repo"
          />
          <TextInput
            label={t('Branch, tag or commit')}
            description={
              input?.ref
                ? t('The URL names {ref}.', { ref: input.ref })
                : t('Leave it empty for the default branch.')
            }
            value={ref}
            onChange={(event) => setRef(event.currentTarget.value)}
            error={refError}
            data-testid="source-ref"
          />
          <Group justify="flex-end">
            <Button
              type="submit"
              disabled={!input || refError !== undefined}
              data-testid="source-open-repo"
            >
              {t('Open the repo')}
            </Button>
          </Group>
        </Stack>
      </form>
      {(sources.pickFolder ||
        (sources.readDrive && sources.drives?.length)) && (
        <>
          <Divider label={t('or')} labelPosition="center" />
          <Group justify="flex-end">
            {sources.readDrive &&
              sources.drives?.map((drive) => (
                <Button
                  key={drive.id}
                  variant="default"
                  onClick={() => setStep({ step: 'drive', drive })}
                  data-testid={`source-drive-${drive.id}`}
                >
                  {t('From {drive}…', { drive: drive.name })}
                </Button>
              ))}
            {sources.pickFolder && (
              <Button
                variant="default"
                onClick={() =>
                  void read(t('the folder'), 'source-folder', () =>
                    sources.pickFolder!()
                  )
                }
                data-testid="source-folder"
              >
                {t('Choose a folder…')}
              </Button>
            )}
          </Group>
        </>
      )}
    </Stack>
  );
}
