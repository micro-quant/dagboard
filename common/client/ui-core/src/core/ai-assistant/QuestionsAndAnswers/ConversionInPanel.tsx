import { t } from '@microquant/model/core/i18n/locale';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Box,
  Button,
  getThemeColor,
  Group,
  Stack,
  Text,
  useMantineTheme,
  VisuallyHidden,
} from '@mantine/core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { lazyPart } from '../../common/lazy-part.tsx';
import { describe, repoLabel } from '../../code-import/conversion.ts';
import {
  usePanelConversion,
  type PanelConversion,
} from '../../code-import/usePanelConversion.ts';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { useShellSlots } from '../../layouts/main-layout/ShellSlots.tsx';
import { refocusIfLost, useFocusChecks } from '../../utils/menu-focus.ts';
import classes from './QuestionsAndAnswers.module.css';

// The log of AI calls loads only once a conversion ends, so it stays out of the app's first load
const DownloadAiCallsButton = lazyPart(async () => ({ default: (await import('../../ai-calls/AiCallsLog.tsx')).DownloadAiCallsButton }), { fallback: 'none' });

/**
 * A conversion in the assistant's panel: the question in its bubble with its files, or its repo,
 * under it, then, once the assistant can take it, what it may cost with Convert and Cancel when
 * that's more than a conversion runs without asking, then each operation as a step while it works, checked
 * when it succeeded and crossed out in red with its error when it failed, and its summary, whose
 * Review and import opens the conversion's review, where nothing is saved until Import.
 * Where the backend prices the model's calls, each step says what the calls that led to it cost,
 * and the conversion what it has spent in all. Once it ends, it offers the log of AI calls to
 * download, with its steps and any error, to see where its cost went or to share it.
 * Its polite status region, there from the start, tells screen readers what it may cost when it
 * asks, "Working on it…" while it runs and then its summary; a failure is said by its alert. Try again gives the focus to Cancel,
 * as Try again goes while it runs.
 */
export const ConversionInPanel = ({
  conversion,
  onRetry,
  onConfirm,
  children,
}: {
  conversion: PanelConversion;
  /** Runs it again, once it failed. */
  onRetry: () => void;
  /** Runs it once the user saw what it may cost. */
  onConfirm: () => void;
  /** What comes last, such as what the assistant needs first. */
  children?: ReactNode;
}) => {
  // ** global state ** //
  const theme = useMantineTheme();
  const { cancel } = usePanelConversion();
  const { assistantSetup } = useShellSlots();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);

  // ** local state ** //
  const [said, setSaid] = useState('');
  const cancelButton = useRef<HTMLButtonElement>(null);
  const keepFocus = useFocusChecks();

  // ** local vars ** //
  const questionColor = getThemeColor(
    theme.components.Button?.defaultProps?.color,
    theme
  );
  const {
    picked,
    note,
    status,
    operations,
    result,
    message,
    keyRefused,
    cost,
  } = conversion;
  // A refused key is set again in the edition's setup, then Try again converts the same files
  const setKey = keyRefused ? assistantSetup?.open : undefined;
  // The code's file, or the repo, then the data files
  const files = [
    picked.code === null ? repoLabel(picked.repo) : picked.code.name,
    ...picked.data.map(({ name }) => name),
  ];
  const prompt = picked.prompt.trim();
  const summary = result?.report?.summary ?? result?.answer;
  const costs = stepCosts(operations);
  const spent = result?.spent?.cost ?? operations.at(-1)?.spent?.cost;
  const run = {
    what: `Convert ${files.join(', ')}`,
    steps: operations.map(({ agent, operation, target, error, spent: soFar }) => ({
      agent,
      operation,
      target,
      ...(error !== undefined && { error }),
      ...(soFar?.cost !== undefined && { spent: soFar.cost }),
    })),
    ...(message !== undefined && { error: message }),
  };

  // ** effects ** //
  // Set once the region is on the page, so that screen readers say each change
  useEffect(() => {
    if (status === 'converting') setSaid(t('Working on it…'));
    else if (status === 'converted') setSaid(summary ?? '');
    else if (status === 'confirm' && cost) setSaid(cost);
    else if (status === 'failed') setSaid('');
  }, [status, summary]);

  // ** handlers ** //
  const review = () =>
    setActiveOverlay({
      type: 'convertCode',
      handedOff: { ...picked, converted: result },
    });
  const retry = () => {
    onRetry();
    keepFocus(() => refocusIfLost(() => [cancelButton.current]));
  };

  return (
    <Stack gap={14} pt={16} pb={16} pl={18} pr={6}>
      <VisuallyHidden role="status" data-testid="conversion-status">
        {said}
      </VisuallyHidden>
      <Box className={classes.question} bg={questionColor}>
        {prompt}
        <Group gap={6} mt={prompt === '' ? 0 : 8} data-testid="question-files">
          {files.map((name) => (
            <span key={name} className={classes.file}>
              {name}
            </span>
          ))}
        </Group>
      </Box>
      {operations.length > 0 && (
        <Stack
          component="ol"
          gap={11}
          className={classes.steps}
          data-testid="conversion-operations"
        >
          {operations.map((operation, index) => {
            // A failed operation didn't happen, whether or not a later one made up for it
            const failed = operation.error !== undefined;
            return (
              <Group
                component="li"
                key={index}
                gap={10}
                wrap="nowrap"
                align="flex-start"
                data-failed={failed || undefined}
              >
                <CustomIconWrapper
                  icon={failed ? 'tabler:x' : 'tabler:check'}
                  size="xs"
                  className={failed ? classes.failed : classes.check}
                />
                <Stack gap={0} style={{ flex: 1 }}>
                  <Text size="sm" c={failed ? 'dimmed' : undefined}>
                    {sentence(describe(operation))}
                  </Text>
                  {operation.error !== undefined && (
                    <Text size="xs" c="red">
                      {t('Failed: {error}', { error: operation.error })}
                    </Text>
                  )}
                </Stack>
                {costs[index] !== undefined && (
                  <Text size="xs" c="dimmed" data-testid="step-cost" style={{ whiteSpace: 'nowrap' }}>
                    {dollars(costs[index])}
                  </Text>
                )}
              </Group>
            );
          })}
        </Stack>
      )}
      {status === 'waiting' && note !== undefined && (
        <Text className={classes.answer}>{note}</Text>
      )}
      {status === 'confirm' && cost && (
        <Stack gap={10} align="flex-start">
          <Text className={classes.answer} data-testid="conversion-cost">
            {cost}
          </Text>
          <Group gap={8}>
            <Button radius={10} onClick={onConfirm}>
              {t('Convert')}
            </Button>
            <Button variant="default" radius={10} onClick={cancel}>
              {t('Cancel')}
            </Button>
          </Group>
        </Stack>
      )}
      {status === 'converting' && (
        <Group justify="space-between" wrap="nowrap">
          <Group gap={10} wrap="nowrap" className={classes.working}>
            <span className={classes.dot} aria-hidden />
            {t('Working on it…')}
            {spent !== undefined && (
              <Text size="xs" c="dimmed" data-testid="conversion-spent">
                {t('About {cost} spent so far', { cost: dollars(spent) })}
              </Text>
            )}
          </Group>
          <Button
            ref={cancelButton}
            variant="subtle"
            color="gray"
            size="xs"
            onClick={cancel}
          >
            {t('Cancel')}
          </Button>
        </Group>
      )}
      {(status === 'converted' || status === 'accepted') && result && (
        <Stack gap={10} align="flex-start">
          <Text className={classes.answer} data-testid="conversion-summary">
            {result.report?.summary ?? result.answer}
          </Text>
          <Group gap={8}>
            {status === 'converted' && (result.bundle || result.saved) && (
              <Button radius={10} onClick={review}>
                {result.bundle ? t('Review and import') : t('Review')}
              </Button>
            )}
            <Suspense fallback={null}>
              <DownloadAiCallsButton run={run} />
            </Suspense>
          </Group>
          {spent !== undefined && (
            <Text size="xs" c="dimmed" data-testid="conversion-spent">
              {t('About {cost} spent in all', { cost: dollars(spent) })}
            </Text>
          )}
        </Stack>
      )}
      {status === 'failed' && (
        <Stack gap={10} align="flex-start">
          <Text className={classes.answer} c="red" role="alert">
            {message}
          </Text>
          <Group gap={8}>
            {setKey && (
              <Button radius={10} onClick={setKey}>
                {t('Set another key')}
              </Button>
            )}
            <Button variant="default" radius={10} onClick={retry}>
              {t('Try again')}
            </Button>
            <Suspense fallback={null}>
              <DownloadAiCallsButton run={run} />
            </Suspense>
          </Group>
          {spent !== undefined && (
            <Text size="xs" c="dimmed" data-testid="conversion-spent">
              {t('About {cost} spent in all', { cost: dollars(spent) })}
            </Text>
          )}
        </Stack>
      )}
      {children}
    </Stack>
  );
};

/**
 * What the model's calls that led to each step cost, from what the conversion had spent by it and
 * by the step before: undefined where the backend doesn't price its calls.
 */
export function stepCosts(operations: readonly { spent?: { cost?: number } }[]): (number | undefined)[] {
  let before = 0;
  return operations.map(({ spent }) => {
    if (spent?.cost === undefined) return undefined;
    const cost = Math.max(0, spent.cost - before);
    before = spent.cost;
    return cost;
  });
}

/** A cost in US dollars, to the cent, and to a tenth of a cent under one. */
const dollars = (cost: number) =>
  `$${cost > 0 && cost < 0.01 ? cost.toFixed(3) : cost.toFixed(2)}`;

/** An operation's line, as a sentence. */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
