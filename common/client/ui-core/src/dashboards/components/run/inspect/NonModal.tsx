import { useEffect, useRef } from 'react';

/**
 * Makes the dialog it's in a non-modal one for assistive technology. Mantine marks each of its
 * dialogs `aria-modal`, which says that the rest of the page is inert, and describes it by its
 * whole body. The run details sit beside the graph, which stays in use, so the page around them
 * isn't inert, and their body is the details themselves, far too long to be read as a description:
 * its title names the dialog, and its sections' headings lead through it. Mantine sets both
 * attributes as it draws the dialog, and the description once its body has mounted, so they are
 * taken off each time they're set. It renders a hidden, empty span, inside the dialog.
 */
export function NonModal() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const dialog = ref.current?.closest('[role="dialog"]');
    if (!dialog) return undefined;
    const unset = () => {
      if (dialog.hasAttribute('aria-modal')) dialog.removeAttribute('aria-modal');
      if (dialog.hasAttribute('aria-describedby')) {
        dialog.removeAttribute('aria-describedby');
      }
    };
    unset();
    const observer = new MutationObserver(unset);
    observer.observe(dialog, {
      attributes: true,
      attributeFilter: ['aria-modal', 'aria-describedby'],
    });
    return () => observer.disconnect();
  }, []);

  return <span ref={ref} hidden />;
}
