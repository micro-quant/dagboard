// Where the keyboard focus goes as the report opens and closes, and as its PDF as an image is made.
// The control that had it goes each time: Share, which the Share dialog gives the focus back to,
// hides with the toolbar in the report, the report's bar goes as it closes, and More ways to save
// a PDF, which its menu gives the focus back to, is disabled while the PDF is made. The focus would
// fall to the page, where a screen reader loses its place and the next Tab starts again from the
// top, so it moves to a control of what shows instead. Nothing moves while the focus is elsewhere.
// The control that starts a check may go with it, so a component that stays, the report's bar or
// the Share dialog, owns each check through `useFocusChecks`, and stops it as it unmounts.
// The menus' checks share the hook that owns them
export { useFocusChecks } from '../../../../core/utils/menu-focus.ts';

const byTour = (tourId: string) =>
  document.querySelector<HTMLElement>(`[data-tour="${tourId}"]`);

// How long the focus may take to fall, and the control to take it to show, as the report renders
// after the dialog's close transition, and how often that is checked
const WITHIN = 2000;
const CHECK_EVERY = 50;

/**
 * Gives the focus to the first of the controls `tourIds` name that takes it, whenever within the
 * next two seconds the focus is on the page itself. Unlike a menu's item, the control may show
 * only after the focus falls, so it's looked for again until one takes it.
 */
function refocusIfLost(tourIds: string[]): () => void {
  const until = Date.now() + WITHIN;
  const timer = window.setInterval(() => {
    const focused = document.activeElement;
    const lost = focused === null || focused === document.body;
    // A hidden or disabled one doesn't take it
    const taken =
      lost &&
      tourIds.some((tourId) => {
        const control = byTour(tourId);
        control?.focus();
        return control != null && document.activeElement === control;
      });
    if (taken || Date.now() >= until) {
      window.clearInterval(timer);
    }
  }, CHECK_EVERY);
  return () => window.clearInterval(timer);
}

/** As the report opens: to its Save as PDF, or to Page Setup while its layout is edited. */
export function keepFocusInReport() {
  return refocusIfLost([
    'report-generate-pdf',
    'report-page-setup',
    'report-close',
  ]);
}

/** As the report closes: to the toolbar's Share, else its More, where the toolbar shows. */
export function keepFocusOnToolbar() {
  return refocusIfLost(['dagboard-toolbar-share', 'dagboard-toolbar-more']);
}

/** Once the PDF as an image is saved, or has failed: back to the menu's button. */
export function keepFocusOnPdfOptions() {
  return refocusIfLost(['report-pdf-options', 'report-generate-pdf']);
}
