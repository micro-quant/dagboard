import { useEffect, useMemo, useRef, useState } from 'react';
import { fitChartsToContainers } from '@microquant/widgets/shared/report-layout.ts';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { flushSync } from 'react-dom';

import { searchChange } from '../../../core/utils/search-change.ts';
import { getColumnCount, type Size } from '../../gridstack/gridsize-util.ts';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import {
  endScreenPrint,
  type ScreenPrintRequest,
} from './hooks/useScreenPrint.ts';
import { PrintFooter } from './ReportPrint.tsx';
import { screenPrintCss } from './utils/print-css.ts';
import { printAsPdf, whenReadyToPrint } from './utils/print-ready.ts';
import { dagboardTitle } from './utils/report-footer.ts';
import { screenPage } from './utils/report-page.ts';

/**
 * The root dagboard's layout as the screen shows it: the width of its content, the columns and
 * rows of the grids of its open tab, as `layout` forces them or the grids' width picks them, and
 * where their widgets are.
 */
function screenLayout(layout: Size | undefined) {
  const content = document.querySelector<HTMLElement>(
    '.report-print-content[data-print-root]'
  );
  const grids = [
    ...(content?.querySelectorAll<HTMLElement>('.grid-stack') ?? []),
  ].filter((grid) => grid.clientWidth > 0);
  const rows = grids
    .flatMap((grid) => [...grid.querySelectorAll(':scope > .grid-stack-item')])
    .reduce(
      (rows, item) =>
        Math.max(
          rows,
          Number(item.getAttribute('gs-y') ?? 0) +
            Number(item.getAttribute('gs-h') ?? 1)
        ),
      0
    );
  const places = grids.flatMap((grid) =>
    [...grid.querySelectorAll(':scope > .grid-stack-item')].map((item) => ({
      grid: grid.id.replace(/^gs-id-/, ''),
      id: item.getAttribute('gs-id') ?? '',
      x: Number(item.getAttribute('gs-x') ?? 0),
      y: Number(item.getAttribute('gs-y') ?? 0),
      w: Number(item.getAttribute('gs-w') ?? 1),
      h: Number(item.getAttribute('gs-h') ?? 1),
    }))
  );
  return {
    width: Math.round(
      content?.firstElementChild?.getBoundingClientRect().width ?? 0
    ),
    columns: getColumnCount(grids[0]?.clientWidth ?? 0, layout),
    rows,
    places,
  };
}

type Theme = 'light' | 'dark' | undefined;

/**
 * Prints the dagboard as the screen shows it, on the paper and in the orientation
 * `request` picked: it shows the light theme, which prints on white paper, waits for the results
 * as the report's print does, then opens the print dialog with the stylesheet that scales the
 * screen's layout to the page, and the footer of every page. Once the dialog closes, the screen
 * goes back to its theme, and the request ends; it also ends if the dagboard closes first.
 */
export function ScreenPrint({ request }: { request: ScreenPrintRequest }) {
  const navigate = useNavigate();
  const { layout, forcedTheme } = useSearch({ strict: false }) as {
    layout: Size | undefined;
    forcedTheme: Theme;
  };
  const whenIdle = useDagboardContext((s) => s.whenIdle);
  const title = useDagboardContext((s) => dagboardTitle(s.dashboard.id));
  const page = useMemo(
    () => screenPage(request.paper, request.orientation),
    [request]
  );
  const [css, setCss] = useState('');
  // The theme the screen goes back to, as it was when the PDF was asked for
  const [screenTheme] = useState(forcedTheme);
  // What the print reads when it's ready, so that a change to them doesn't start it again
  const latest = useRef({ navigate, whenIdle, layout, title });
  latest.current = { navigate, whenIdle, layout, title };

  useEffect(() => {
    let cancelled = false;
    const setTheme = (theme: Theme) =>
      latest.current.navigate(searchChange({ forcedTheme: theme }, { replace: true }));
    const afterPrint = () => {
      endScreenPrint();
      if (screenTheme !== 'light') {
        void setTheme(screenTheme);
      }
    };
    void (async () => {
      if (screenTheme !== 'light') {
        await setTheme('light');
      }
      await whenReadyToPrint(latest.current.whenIdle);
      if (cancelled) {
        return;
      }
      flushSync(() =>
        setCss(screenPrintCss(page, screenLayout(latest.current.layout)))
      );
      fitChartsToContainers();
      window.addEventListener('afterprint', afterPrint, { once: true });
      printAsPdf(latest.current.title);
    })();
    return () => {
      cancelled = true;
    };
  }, [page, screenTheme]);

  // Leaving the dagboard, or its layout for the report, drops a print it hasn't made. React's
  // strict mode mounts it again at once, which keeps it.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) {
          endScreenPrint();
        }
      });
    };
  }, []);

  return (
    <>
      {css && <style data-screen-print>{css}</style>}
      <PrintFooter />
    </>
  );
}
