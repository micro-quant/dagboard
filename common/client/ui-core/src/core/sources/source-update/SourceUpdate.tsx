import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
} from '@mantine/core';
import { isWidgetCode, type WorkspaceSources } from '@microquant/api-core';
import {
  isCommit,
  type SourceUpdateReview,
} from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { rejectionMessage } from '../../backend/errors.ts';
import {
  CodeFindings,
  dagboardsDescription,
} from '../../bundles/untrusted/CodeFindings.tsx';
import { TrustDialog } from '../../bundles/untrusted/TrustDialog.tsx';
import { openSettings } from '../../user-settings/openSettings.ts';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import {
  useSourceChanges,
  useWorkspaceSources,
  versionText,
} from '../workspace-sources.ts';
import { useFocusReturnOnMount } from '../../hooks/useFocusReturnOnMount.ts';
import { Commits } from './Commits.tsx';
import { fileKind, trustFile } from './files.ts';
import { OtherFiles } from './OtherFiles.tsx';
import { OutOfSync } from './OutOfSync.tsx';
import { currentText, updateNote } from './update-text.ts';

type Step =
  | { step: 'reading' }
  | { step: 'failed'; message: string }
  | { step: 'current'; review: SourceUpdateReview }
  | { step: 'review'; review: SourceUpdateReview; failed?: string };

export function SourceUpdate({
  sources,
  namespace,
}: {
  sources: WorkspaceSources;
  namespace: string;
}) {
  const { refresh } = useSourceChanges();
  const { data: listed } = useWorkspaceSources();
  const source = listed?.sources.find((s) => s.namespace === namespace);
  const title = source?.title ?? namespace;
  const [step, setStep] = useState<Step>({ step: 'reading' });
  const [applying, setApplying] = useState(false);
  // Each read starts a flow, and closing ends it: an answer for an earlier flow is dropped
  const flow = useRef(0);

  const read = async () => {
    const current = ++flow.current;
    setStep({ step: 'reading' });
    try {
      const review = await sources.reviewUpdate(namespace);
      if (current !== flow.current) return;
      setStep(
        review.to === review.from
          ? { step: 'current', review }
          : { step: 'review', review }
      );
    } catch (error) {
      if (current === flow.current) {
        setStep({ step: 'failed', message: await rejectionMessage(error) });
      }
    }
  };

  useEffect(() => {
    void read();
    return () => {
      flow.current++;
    };
  }, []);

  // Back to Settings' Sources, which shows the version the app reads
  const close = () => {
    flow.current++;
    openSettings('sources');
  };

  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const apply = async (review: SourceUpdateReview) => {
    setApplying(true);
    try {
      await sources.applyUpdate({ namespace, version: review.to });
      refresh();
      if (
        source?.kind === 'git' &&
        isCommit(review.to) &&
        sources.checkLibraryUpdate !== undefined &&
        sources.trustGitVersion !== undefined
      ) {
        // The user reviewed and trusted the new commit, so the workspace's dagboards that use the
        // library at another commit may move to it too, once each passes its check there. Where
        // trusting it fails, the check says so, with Try again
        await sources
          .trustGitVersion({ repo: namespace, commit: review.to })
          .catch(() => undefined);
        flow.current++;
        setActiveOverlay({
          type: 'libraryUpdate',
          repo: namespace,
          to: review.to,
          version: versionText(review.to) ?? review.to,
        });
        return;
      }
      close();
    } catch (error) {
      const failed = await rejectionMessage(error);
      setStep((shown) =>
        shown.step === 'review' ? { ...shown, failed } : shown
      );
      setApplying(false);
    }
  };

  // Mounted open and gone once closed, so Mantine can't give the focus back itself
  useFocusReturnOnMount();

  // What the check is doing, then what it found, said as each shows, and where the focus waits
  // while Try again reads again, since the button goes as it reads
  const status = useRef<HTMLDivElement>(null);
  // The button of the step the read ends at, which then takes the focus back
  const action = useRef<HTMLButtonElement>(null);
  const retrying = useRef(false);
  const retry = () => {
    retrying.current = true;
    flushSync(() => void read());
    status.current?.focus();
  };
  useEffect(() => {
    if (!retrying.current || step.step === 'reading') return;
    retrying.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body || active === status.current) {
      action.current?.focus();
    }
  }, [step.step]);

  if (step.step === 'review') {
    const { review } = step;
    const files = review.files.flatMap((file) => {
      const shown = trustFile(file);
      return shown ? [shown] : [];
    });
    // The code a scan reads: the Logic Bricks' and widgets' files it adds or changes
    const checked = review.files.filter(
      ({ path, text }) =>
        text !== undefined &&
        (fileKind(path)?.kind === 'brick' || isWidgetCode(path))
    );
    return (
      <TrustDialog
        opened
        name={title}
        files={files}
        noBricks={t('No changes to Logic Bricks')}
        note={updateNote(title, review, source?.private === true)}
        findings={
          <>
            <Commits commits={review.commits} />
            <OutOfSync review={review} />
            <OtherFiles review={review} />
            <CodeFindings
              name={title}
              description={dagboardsDescription(
                files
                  .filter(({ kind }) => kind === 'dagboard')
                  .map(({ id }) => ({ id }))
              )}
              files={checked.map(({ path, text }) => ({ path, text: text! }))}
              {...(source && { modules: [source.library] })}
              update={{
                diff: checked.map(({ diff }) => diff ?? '').join(''),
                commits: review.commits,
              }}
            />
          </>
        }
        trusting={applying}
        failed={step.failed}
        trustLabel={t('Trust and update')}
        onTrust={() => void apply(review)}
        onCancel={close}
      />
    );
  }

  return (
    <Modal
      opened
      onClose={close}
      title={t('Check {name} for updates', { name: title })}
      size="lg"
    >
      <Box
        ref={status}
        role="status"
        tabIndex={-1}
        data-testid="source-update-status"
      >
        {step.step === 'reading' && (
          <Group gap="sm">
            <Loader size="sm" />
            <Text size="sm">
              {t('Reading what {name} has now…', { name: title })}
            </Text>
          </Group>
        )}
        {step.step === 'current' && (
          <Text size="sm" data-testid="source-current">
            {currentText(title, step.review.to)}
          </Text>
        )}
      </Box>
      {step.step === 'current' && (
        <Group justify="flex-end" mt="md">
          <Button ref={action} onClick={close}>
            {t('OK')}
          </Button>
        </Group>
      )}
      {step.step === 'failed' && (
        <Stack>
          <Alert color="red" title={t("Couldn't read {name}", { name: title })}>
            {step.message}
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {t('Close')}
            </Button>
            <Button ref={action} onClick={retry} data-testid="source-retry">
              {t('Try again')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
