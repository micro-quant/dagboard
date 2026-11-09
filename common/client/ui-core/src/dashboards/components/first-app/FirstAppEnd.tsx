import { Button, Group, Text, VisuallyHidden } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useState } from 'react';

import {
  useHasAssistant,
  useOpenAssistant,
} from '../../../core/ai-assistant/hooks/useAskAssistant.ts';
import useAppRouter from '../../../core/hooks/useAppRouter.tsx';
import { useShellSlotsIfAny } from '../../../core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '../../../core/tenant/TenantProvider.tsx';
import {
  PRICES_BRICK,
  REAL_PRICES_BRICK,
} from '../../../core/tips/first-app.ts';
import { useFirstAppStore } from '../../../core/tips/useFirstAppStore.ts';
import { newFunctionPage } from '../../../functions/utils/fn-utils.ts';
import { GuidePopover } from './GuidePopover.tsx';

// How long after the end shows its live region says it: a screen reader says what changes in a
// live region that's already there, not what a new one holds as it comes
const SAY_AFTER_MS = 250;

/**
 * The end, once the app is saved: what to make next. A live region says it, since it takes the
 * focus only from a card that had it, and Escape closes it, as Close does.
 */
export function FirstAppEnd() {
  // ** global state ** //
  const { tips: editionTips } = useShellSlotsIfAny();
  const hasAssistant = useHasAssistant();
  const openAssistant = useOpenAssistant();
  const scope = useScope();
  const { push } = useAppRouter();
  const end = useFirstAppStore((s) => s.end);

  // ** handlers ** //
  // The edition's Make, or else a new brick's page
  const make = () => {
    end();
    if (editionTips?.make) {
      editionTips.make();
    } else {
      push(scope.links.function(newFunctionPage(scope)));
    }
  };

  // ** local vars ** //
  const title = t('Done: that’s a dagboard');
  const text = hasAssistant
    ? t('Next, make bricks of your own with Make, or ask the assistant to build an app for you.')
    : t('Next, make bricks of your own with Make.');

  return (
    <>
      <SaidOnce text={`${title}. ${text}`} />
      <GuidePopover
        kind="end"
        title={title}
        text={text}
        onEscape={end}
        extra={
          <Text size="xs" c="dimmed" mt="xs">
            {t('Its prices are made up by {mock}, a mock feed. For real ones, swap in {real} later, with a Coinbase product such as BTC-USD.', { mock: PRICES_BRICK, real: REAL_PRICES_BRICK })}
          </Text>
        }
        actions={
          <>
            <Button size="xs" variant="subtle" onClick={end}>
              {t('Close')}
            </Button>
            <Group gap="xs" wrap="nowrap" ml="auto">
              {hasAssistant && (
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    end();
                    openAssistant();
                  }}
                >
                  {t('Ask the assistant')}
                </Button>
              )}
              <Button size="xs" onClick={make}>
                {t('Make')}
              </Button>
            </Group>
          </>
        }
      />
    </>
  );
}

/** A polite live region that says `text` once it's there */
function SaidOnce({ text }: { text: string }) {
  const [said, setSaid] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setSaid(text), SAY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  return (
    <VisuallyHidden role="status" aria-live="polite">
      {said}
    </VisuallyHidden>
  );
}
