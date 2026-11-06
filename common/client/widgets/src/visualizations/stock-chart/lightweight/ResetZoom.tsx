import { t } from '@microquant/model/core/i18n/locale';

import type { ChartLook } from '../../../shared/chart-theme.ts';
import type { Plot } from './plot.ts';

interface ResetZoomProps {
  /** The plot, whose top right corner the button sits in, or none before it's laid out. */
  plot: Plot | undefined;
  look: ChartLook;
  onReset: () => void;
}

/** The zoomed chart's Reset zoom button, which shows on screen only, as Highcharts' does. */
export function ResetZoom({ plot, look, onReset }: ResetZoomProps) {
  return (
    <button
      type="button"
      className="report-screen-only"
      onClick={onReset}
      style={{
        position: 'absolute',
        top: 4,
        right: (plot?.right ?? 0) + 8,
        zIndex: 3,
        padding: '2px 8px',
        border: `1px solid ${look.lines}`,
        borderRadius: 4,
        background: look.background,
        color: look.text,
        cursor: 'pointer',
        fontFamily: look.fontFamily,
        fontSize: look.fontSize * 0.75,
      }}
    >
      {t('Reset zoom')}
    </button>
  );
}
