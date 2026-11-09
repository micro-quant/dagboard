import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef } from 'react';
import { VisuallyHidden } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import Panel from '@microquant/ui-kit/core/common/resizable-panels/Panel.tsx';
import { CANCEL_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

import { BrickConsole, type ConsoleLog } from './BrickConsole.tsx';

/**
 * The brick page's console, which scrolls to its newest line as lines come, at once where the
 * system asks for reduced motion, with Clear console in its header. A click on an error's line
 * goes to it in the code, through `onGoTo`. Its polite status region, there from the start, says
 * `status` for screen readers: how a run or a save went, which the console shows, while the focus
 * stays where it was.
 */
export function ConsolePanel({
  logs,
  status = '',
  isRunning,
  onClear,
  onGoTo,
}: {
  logs: ConsoleLog[];
  status?: string;
  isRunning: boolean;
  onClear: () => void;
  onGoTo: (line: number, column: number) => void;
}) {
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  // Read as it renders, so that the first scroll follows it too
  const reducedMotion = useReducedMotion(false, {
    getInitialValueInEffect: false,
  });

  useEffect(() => {
    const scrollToBottom = () => {
      scrollAreaRef.current?.scrollTo({
        top: scrollAreaRef.current?.scrollHeight,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    };
    const timeout = setTimeout(scrollToBottom, 0);

    return () => clearTimeout(timeout);
  }, [logs, reducedMotion]);

  return (
    <Panel
      order={7}
      ref={scrollAreaRef}
      panelId="console-panel"
      withCard
      withScrollArea
      title={t('Console')}
      cardProps={{ withBorder: true }}
      panelActions={[
        {
          btnType: 'action-icon',
          tooltip: t('Clear console'),
          icon: CANCEL_ICON,
          onClick: onClear,
          disabled: logs.length === 0,
          label: t('Clear console'),
          type: 'object',
        },
      ]}
    >
      <VisuallyHidden role="status" data-testid="brick-console-status">
        {status}
      </VisuallyHidden>
      <BrickConsole logs={logs} isRunning={isRunning} onGoTo={onGoTo} />
    </Panel>
  );
}
