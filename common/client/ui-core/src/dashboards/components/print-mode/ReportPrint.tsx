import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type {
  InputWidgetNode,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import { formatDate } from '@microquant/model/core/i18n/locale';
import { fitChartsToContainers } from '@microquant/widgets/shared/report-layout.ts';

import { useDefaultAppearance } from '../../../core/appearance/AppearanceProvider.tsx';
import { useAppearance } from '../../../core/appearance/hooks/useAppearance.ts';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { useReportPage } from './hooks/useReportPage.ts';
import {
  cancelReportPrint,
  isReportPrintRequested,
  useReportPrintRequested,
} from './hooks/useReportPrint.ts';
import { reportPrintCss, type GridPlace } from './utils/print-css.ts';
import {
  currentUrl,
  fillFields,
  hasFields,
  isolated,
  type PageSetupFields,
} from './utils/page-setup-text.ts';
import { printAsPdf, whenReadyToPrint } from './utils/print-ready.ts';
import {
  dagboardTitle,
  inputText,
  madeWithText,
  resultsText,
} from './utils/report-footer.ts';
import { reportLocale } from './utils/report-page.ts';

// Rows the grids may take beyond their widgets' own, where gridstack moves a widget down
const SPARE_ROWS = 32;

/** The rows the report's grids take: below the lowest widget, and some spare. */
function reportRows(nodesById: Record<number, NodeType>): number {
  return (
    Object.values(nodesById).reduce(
      (rows, node) =>
        node.type === 'vizWidget'
          ? Math.max(rows, node.layouts.report.row + node.layouts.report.h)
          : rows,
      0
    ) + SPARE_ROWS
  );
}

/** Where the report's widgets are, in the grids of their panels. */
function reportPlaces(
  outputPanelsById: Record<string, { vizWidgetIds: number[] }>,
  nodesById: Record<number, NodeType>
): GridPlace[] {
  return Object.entries(outputPanelsById).flatMap(([grid, panel]) =>
    panel.vizWidgetIds.flatMap((id) => {
      const node = nodesById[id];
      if (node?.type !== 'vizWidget') return [];
      const { col, row, w, h } = node.layouts.report;
      return [{ grid, id: `${id}`, x: col, y: row, w, h }];
    })
  );
}

/**
 * Opens the browser's print dialog for the report once it's asked to and ready: it shows every tab,
 * the computes and reads queued for them are done, no widget shows its loader, the fonts have
 * loaded, and the page has drawn what they gave. The charts then take their containers' sizes,
 * since Highcharts and ECharts follow a resize only later. Asked again, as by the report's Save as
 * PDF, it waits the same way.
 */
function usePrintWhenAsked() {
  const requested = useReportPrintRequested();
  const showsEveryTab = useDagboardContext((s) => s.showsEveryTab);
  const whenIdle = useDagboardContext((s) => s.whenIdle);
  // The title the PDF is named after, read when the dialog opens, so that a rename doesn't start it again
  const title = useRef('');
  title.current = useDagboardContext((s) => dagboardTitle(s.dashboard.id));

  useEffect(() => {
    if (!requested || !showsEveryTab) {
      return;
    }
    let cancelled = false;
    void (async () => {
      await whenReadyToPrint(whenIdle);
      if (cancelled || !isReportPrintRequested()) {
        return;
      }
      cancelReportPrint();
      fitChartsToContainers();
      printAsPdf(title.current);
    })();
    return () => {
      cancelled = true;
    };
  }, [requested, showsEveryTab, whenIdle]);
}

/**
 * The footer of every printed page: the dagboard's title, "Untitled Dagboard" until it's
 * saved, when its results are from, its inputs' values, and the deployment's name, from
 * the appearance. The screen never shows it.
 */
export function PrintFooter() {
  const locale = reportLocale();
  const title = useDagboardContext((s) => dagboardTitle(s.dashboard.id));
  const resultsAt = useDagboardContext((s) => s.resultsAt);
  const snapshotShown = useDagboardContext((s) => s.snapshotShown);
  const nodesById = useDagboardContext((s) => s.nodesById);
  const hiddenNodeIds = useDagboardContext((s) => s.hiddenNodeIds);
  const widgetValuesById = useDagboardContext((s) => s.widgetValuesById);
  const { name } = useAppearance('branding');
  const { branding } = useDefaultAppearance();

  const inputs = Object.entries(nodesById)
    .filter(
      ([id, node]) =>
        node.type === 'inpWidget' && !hiddenNodeIds.includes(parseInt(id))
    )
    .map(([id, node]) => ({
      label:
        (node as InputWidgetNode).label || (node as InputWidgetNode).subType,
      text: inputText(widgetValuesById[parseInt(id)] ?? [], locale),
    }))
    .filter(({ text }) => text !== '');

  return (
    <footer className="report-print-footer" style={{ display: 'none' }}>
      <div>
        <div className="report-print-footer-title">
          <strong>{title}</strong>
          {' · '}
          {resultsText(resultsAt, snapshotShown, locale)}
        </div>
        {inputs.length > 0 && (
          <div
            className="report-print-footer-inputs"
            data-testid="report-footer-inputs"
          >
            {inputs
              .map(({ label, text }) => `${isolated(label)}: ${isolated(text)}`)
              .join(' · ')}
          </div>
        )}
      </div>
      <div style={{ whiteSpace: 'nowrap' }}>
        {madeWithText((name as string) || branding.name)}
      </div>
    </footer>
  );
}

/** A header or footer of the Page Setup, as each printed page shows it: its three texts. */
function PrintFields({
  className,
  fields,
}: {
  className: string;
  fields: PageSetupFields;
}) {
  return (
    <div
      className={`report-print-fields ${className}`}
      style={{ display: 'none' }}
    >
      <div>{fields.left}</div>
      <div>{fields.center}</div>
      <div>{fields.right}</div>
    </div>
  );
}

/**
 * The header or footer the report's Page Setup gives every printed page, with its placeholders
 * filled in: `${date}`, `${dashboardName}` and `${currentUrl}`. The page count, which only the
 * browser knows as it prints, is left out; the PDF as an image has it. The page puts the header
 * before the report's content and the footer after it, since a tagged PDF, which a screen reader
 * reads, follows the page's order rather than where each prints.
 */
export function PageSetupPrint({ part }: { part: 'header' | 'footer' }) {
  const fields = useDagboardContext((s) => s.dashboard.settings.report[part]);
  const dashboardName = useDagboardContext((s) =>
    dagboardTitle(s.dashboard.id)
  );
  const values = useMemo(
    () => ({
      date: formatDate(new Date()),
      dashboardName,
      currentUrl: currentUrl(),
    }),
    [dashboardName]
  );

  return hasFields(fields) ? (
    <PrintFields
      className={
        part === 'header' ? 'report-print-header' : 'report-print-footer-fields'
      }
      fields={fillFields(fields, values)}
    />
  ) : null;
}

/**
 * What a report adds after its content for the browser's print: its print stylesheet, for its
 * page, the footer of every page, and its Page Setup's footer. Its Page Setup's header goes before
 * the content. It opens the print dialog when the report is asked to print.
 */
export function ReportPrint() {
  const page = useReportPage();
  const rows = useDagboardContext((s) => reportRows(s.nodesById));
  const outputPanelsById = useDagboardContext((s) => s.outputPanelsById);
  const nodesById = useDagboardContext((s) => s.nodesById);
  const places = useMemo(
    () => reportPlaces(outputPanelsById, nodesById),
    [outputPanelsById, nodesById]
  );
  usePrintWhenAsked();

  return (
    <>
      <style data-report-print>{reportPrintCss(page, rows, places)}</style>
      <PageSetupPrint part="footer" />
      <PrintFooter />
    </>
  );
}

const contents = { display: 'contents' } as const;

/**
 * Holds the dagboard's panels. On screen it lays nothing out, and in print it's a table whose
 * footer row, which the browser repeats on every page, keeps the room that the fixed footer draws
 * in, and whose header row, likewise, the room of the report's Page Setup header. A print
 * of the screen's layout scales its content, the root dagboard's.
 */
export function ReportPrintFrame({
  root,
  children,
}: {
  root: boolean;
  children: ReactNode;
}) {
  return (
    <table className="report-print-frame" role="presentation" style={contents}>
      <thead style={{ display: 'none' }}>
        <tr>
          <td>
            <div className="report-print-header-space" />
          </td>
        </tr>
      </thead>
      <tfoot style={{ display: 'none' }}>
        <tr>
          <td>
            <div className="report-print-footer-space" />
          </td>
        </tr>
      </tfoot>
      <tbody style={contents}>
        <tr style={contents}>
          <td style={contents}>
            <div
              className="report-print-content"
              data-print-root={root || undefined}
              style={contents}
            >
              {children}
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  );
}
