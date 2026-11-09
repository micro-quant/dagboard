import { t } from '@microquant/model/core/i18n/locale';

import type { ChartLook } from '../../chart-theme.ts';

/** The button that shows while the chart is zoomed, which takes it back to the whole range. */
export default function ResetZoomButton({
  look,
  onClick,
}: {
  look: ChartLook;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="report-screen-only"
      onClick={onClick}
      style={{
        position: 'absolute',
        top: 4,
        right: 8,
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
