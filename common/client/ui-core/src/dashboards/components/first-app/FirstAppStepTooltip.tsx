import { Anchor, Button, Code, Group, VisuallyHidden } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useState } from 'react';

import {
  useHasAssistant,
  useOpenAssistant,
} from '../../../core/ai-assistant/hooks/useAskAssistant.ts';
import { fillField, findAnchor } from '../../../core/tips/anchors.ts';
import {
  FIRST_APP_STEPS,
  type partOf,
} from '../../../core/tips/first-app.ts';
import { useFirstAppStore } from '../../../core/tips/useFirstAppStore.ts';
import { GuidePopover } from './GuidePopover.tsx';

// How long a step goes without a control on the page to point at before its card shows at the
// page's foot: long enough that a control that's missing only between two looks at the page, as a
// dialog closes, doesn't make it flash there
export const STRANDED_MS = 1000;

/**
 * A step's tooltip, beside its `anchor`, with `text`, while there's one on screen, which of the
 * step's parts it is, and a ring round the `option` to pick once its list is open. `next`:
 * the first step left, after the step that Back went to, which Next goes on to. A live region
 * says each step as it comes, with its number. A step with no control on the page to point at
 * while no `dialog` is open, as one that builds on a step that was skipped, would wait for ever,
 * with no way to end the tutorial: its card shows at the page's foot then, with its buttons.
 */
export function FirstAppStepTooltip({
  index,
  anchor,
  text,
  option,
  fill,
  part,
  next,
  dialog = false,
}: {
  index: number;
  anchor: string | undefined;
  text: string | undefined;
  option?: string;
  fill?: string;
  part: ReturnType<typeof partOf>;
  next: number | undefined;
  dialog?: boolean;
}) {
  // ** global state ** //
  const hasAssistant = useHasAssistant();

  // ** local state ** //
  const waits = anchor === undefined && !dialog;
  // A card that has the focus, as Skip step leaves it, stays at once, rather than drop the focus
  const stranded =
    useLasting(waits, STRANDED_MS) ||
    (waits && document.activeElement?.closest('[data-first-app="step"]') != null);

  // ** local vars ** //
  const step = FIRST_APP_STEPS[index]!;
  const heading =
    t('Step {step} of {steps}', { step: index + 1, steps: FIRST_APP_STEPS.length }) +
    (part ? ` · ${t('part {part} of {parts}', part)}` : '');
  const said =
    text ??
    (stranded
      ? t('This step builds on one you skipped, so there’s nothing to point at yet. Go Back to it, or skip this step too.')
      : '');

  return (
    <>
      <VisuallyHidden role="status" aria-live="polite">
        {`${heading}: ${step.title}. ${said}`}
      </VisuallyHidden>
      {(anchor !== undefined || stranded) && (
        <GuidePopover
          kind="step"
          step={step.id}
          anchor={anchor}
          option={option}
          heading={heading}
          title={step.title}
          text={said}
          extra={
            <>
              {fill !== undefined && anchor !== undefined && (
                <FillIn anchor={anchor} value={fill} />
              )}
              {index === 0 && hasAssistant && <AssistantInstead />}
            </>
          }
          actions={<StepButtons index={index} next={next} />}
        />
      )}
    </>
  );
}

/** Whether `on` has held for `ms`: false at once as it goes off */
function useLasting(on: boolean, ms: number): boolean {
  const [lasted, setLasted] = useState(false);
  useEffect(() => {
    setLasted(false);
    if (!on) return;
    const timer = window.setTimeout(() => setLasted(true), ms);
    return () => window.clearTimeout(timer);
  }, [on, ms]);
  return on && lasted;
}

/** The value to type, which Fill in puts in the field for the user */
function FillIn({ anchor, value }: { anchor: string; value: string }) {
  return (
    <Group gap="xs" mt="xs" wrap="nowrap">
      <Code>{value}</Code>
      <Button
        size="compact-xs"
        variant="light"
        aria-label={t('Fill in {value}', { value })}
        onClick={() => fillField(findAnchor(anchor), value)}
      >
        {t('Fill in')}
      </Button>
    </Group>
  );
}

/**
 * The first step's offer of the assistant instead, which ends the tutorial: a link-like button,
 * whose text wraps inside the card in every language, as a Button's label doesn't
 */
function AssistantInstead() {
  const openAssistant = useOpenAssistant();
  const end = useFirstAppStore((s) => s.end);
  return (
    <Anchor
      component="button"
      type="button"
      size="xs"
      fw={600}
      ta="left"
      display="block"
      mt="xs"
      onClick={() => {
        end();
        openAssistant();
      }}
    >
      {t('Or describe your app and let the assistant build it')}
    </Anchor>
  );
}

/**
 * End tutorial, Back after the first step, and Skip step, or Next on a step that Back went to,
 * which goes on to `next`
 */
function StepButtons({
  index,
  next,
}: {
  index: number;
  next: number | undefined;
}) {
  const end = useFirstAppStore((s) => s.end);
  const skip = useFirstAppStore((s) => s.skip);
  const goBack = useFirstAppStore((s) => s.goBack);
  const goNext = useFirstAppStore((s) => s.goNext);
  const step = FIRST_APP_STEPS[index]!;
  return (
    <>
      <Button size="xs" variant="subtle" onClick={end}>
        {t('End tutorial')}
      </Button>
      <Group gap="xs" wrap="nowrap" ml="auto">
        {index > 0 && (
          <Button
            size="xs"
            variant="default"
            onClick={() => goBack(index - 1)}
          >
            {t('Back')}
          </Button>
        )}
        {next === undefined ? (
          <Button size="xs" variant="default" onClick={() => skip(step.id)}>
            {t('Skip step')}
          </Button>
        ) : (
          <Button size="xs" onClick={() => goNext(index, next)}>
            {t('Next')}
          </Button>
        )}
      </Group>
    </>
  );
}
