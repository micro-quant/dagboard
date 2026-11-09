import { t } from '@microquant/model/core/i18n/locale';
import type { ChartLook } from '../chart-theme.ts';

/** A Highcharts marker, which a series' points show in the legend as on the chart. */
export type LegendMarker =
  | 'circle'
  | 'diamond'
  | 'square'
  | 'triangle'
  | 'triangle-down';

/**
 * A series in a chart's legend: its name, color, the symbol of its type, and its points' marker,
 * a circle unless it says.
 */
export interface LegendItem {
  name: string;
  color: string;
  symbol: 'line' | 'circle' | 'rect';
  marker?: LegendMarker;
  shown: boolean;
}

// Each marker in the 16 by 12 box of a legend's symbol, centred on its middle
const MARKERS: Record<LegendMarker, string> = {
  circle: '',
  diamond: 'M8 1.5 L12.5 6 L8 10.5 L3.5 6 Z',
  square: 'M4.5 2.5 H11.5 V9.5 H4.5 Z',
  triangle: 'M8 2 L12 10 H4 Z',
  'triangle-down': 'M4 2 H12 L8 10 Z',
};

interface ChartLegendProps {
  items: readonly LegendItem[];
  look: ChartLook;
  onToggle: (name: string) => void;
}

/**
 * A chart's legend in HTML, below the chart: a button for each series, which shows or hides it, as
 * Highcharts' accessible legend does. Each is named "Show" and the series' name, and pressed while
 * it shows. Its symbols are SVG, so they print without the browser's background graphics. It takes
 * at most half the chart's card, as Highcharts' legend below a chart does, and scrolls past that,
 * so that a chart of many series keeps room for its plot.
 */
export default function ChartLegend({
  items,
  look,
  onToggle,
}: ChartLegendProps) {
  return (
    <div
      role="group"
      aria-label={t('Show or hide series')}
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: '2px 16px',
        padding: '2px 8px',
        maxHeight: '50%',
        boxSizing: 'border-box',
        overflowY: 'auto',
        flexShrink: 0,
        fontFamily: look.fontFamily,
        fontSize: look.fontSize * 0.8,
      }}
    >
      {items.map(({ name, color, symbol, marker = 'circle', shown }) => {
        // As Highcharts and ECharts show a hidden series: in the lines' color
        const shade = shown ? color : look.lines;
        return (
          <button
            key={name}
            type="button"
            aria-label={t('Show {name}', { name })}
            aria-pressed={shown}
            onClick={() => onToggle(name)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              // At least WCAG's 24 px pointer target, as wrapped rows sit only 2 px apart
              minHeight: 24,
              padding: 0,
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              font: 'inherit',
              color: shown ? look.text : look.lines,
            }}
          >
            <svg width="16" height="12" aria-hidden="true">
              {symbol == 'line' && (
                <line
                  x1="0"
                  y1="6"
                  x2="16"
                  y2="6"
                  stroke={shade}
                  strokeWidth="2"
                />
              )}
              {symbol == 'rect' ? (
                <rect x="2" y="0" width="12" height="12" rx="2" fill={shade} />
              ) : marker == 'circle' ? (
                <circle cx="8" cy="6" r="4" fill={shade} />
              ) : (
                <path d={MARKERS[marker]} fill={shade} />
              )}
            </svg>
            {name}
          </button>
        );
      })}
    </div>
  );
}
