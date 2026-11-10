import { Button } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { useFirstAppStore } from '../../../core/tips/useFirstAppStore.ts';
import { GuidePopover } from './GuidePopover.tsx';

/**
 * The offer, beside the +. It shows unasked, so it leaves the focus where it is: a live region says
 * it once, and Tab from the + goes into it, as if it came next after the + in the page.
 */
export function FirstAppOffer() {
  const start = useFirstAppStore((s) => s.start);
  const end = useFirstAppStore((s) => s.end);
  const title = t('Build your first app in 2 minutes?');
  return (
    <GuidePopover
      kind="offer"
      anchor="dagboard-add-floating"
      fromAnchor
      said={`${title} ${t('Press Tab from the add button to reach Start or Not now.')}`}
      title={title}
      text={t('Seven short steps make an app that charts made-up prices for a ticker and their moving average. Each step moves on once you’ve done it.')}
      actions={
        <>
          <Button size="xs" variant="default" onClick={end}>
            {t('Not now')}
          </Button>
          <Button size="xs" onClick={start}>
            {t('Start')}
          </Button>
        </>
      }
    />
  );
}
