import { t } from '@microquant/model/core/i18n/locale';
import type { ReactNode } from 'react';

import { CrashStatus } from '../../core/common/CrashStatus.tsx';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';

/** What a screen reader says of the widgets, by their labels, that couldn't be drawn. */
export function describeWidgetCrashes(labels: string[]): string {
  return labels.length === 1
    ? t("Couldn't draw the widget {name}.", { name: labels[0]! })
    : t("{count} widgets couldn't be drawn: {names}.", {
        count: labels.length,
        names: labels.join(', '),
      });
}

/**
 * The dagboard's widgets' crashes, said in one polite message for those that crash together, once
 * each while it stays crashed. A run that's on says how it ended first, so the user hears that it's
 * done and then which widgets it couldn't draw.
 */
export function WidgetCrashStatus({ children }: { children: ReactNode }) {
  const running = useDagboardContext(
    (s) => s.run !== null && s.run.outcome === undefined
  );
  return (
    <CrashStatus
      describe={describeWidgetCrashes}
      held={running}
      testId="dagboard-widget-crashes"
    >
      {children}
    </CrashStatus>
  );
}
