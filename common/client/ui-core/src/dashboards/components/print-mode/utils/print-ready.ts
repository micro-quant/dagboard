import { pdfName } from './report-footer.ts';

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Waits until a print shows the dagboard's results: `whenIdle` resolves once the computes and reads
 * queued are done and no widget shows its loader, then the fonts load, and the page draws what they
 * gave.
 */
export async function whenReadyToPrint(
  whenIdle: () => Promise<void>
): Promise<void> {
  await whenIdle();
  await document.fonts?.ready;
  await nextFrame();
  await nextFrame();
}

/**
 * Opens the browser's print dialog, with the document titled as the dagboard's PDF is named while
 * it's open: a browser's Save as PDF names its file after the document's title, which the tab shows
 * with the edition's name after the dagboard's, so the PDF would be named unlike the one Download
 * PDF (image) saves. The tab's title comes back once the dialog closes, unless the document was
 * renamed meanwhile.
 */
export function printAsPdf(title: string): void {
  const tabTitle = document.title;
  const name = pdfName(title);
  document.title = name;
  window.addEventListener(
    'afterprint',
    () => {
      if (document.title === name) document.title = tabTitle;
    },
    { once: true }
  );
  window.print();
}
