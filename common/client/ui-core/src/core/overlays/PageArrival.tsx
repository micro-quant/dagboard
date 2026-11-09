import { useEffect, useState } from 'react';
import { VisuallyHidden } from '@mantine/core';
import { useRouter } from '@tanstack/react-router';

/** How long after a page resolves its title is read: time for it to render and name itself. */
export const ARRIVAL_DELAY_MS = 250;

/**
 * Says the page a navigation inside the app opened, as a full page load would: a screen reader
 * reads the title of a page it loads, but not a title a script changes, so without this a link
 * to another page of the app is silent, and its focus, on a link that went with the page it was
 * on, is lost to the body. Once the new page has rendered, a polite status region says its title,
 * as the tab shows it. The focus stays where it is: on the body, the page's keys, such as Esc for
 * a tip or the arrows between a dagboard's tabs, take it as no element's. The first page isn't
 * said, as the browser says its title already, and neither is a change of the search or hash
 * alone, which keeps the page.
 */
export function PageArrival() {
  const router = useRouter();
  const [said, setSaid] = useState('');

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = router.subscribe('onResolved', ({ fromLocation, pathChanged }) => {
      if (fromLocation === undefined || !pathChanged) {
        return;
      }
      clearTimeout(timer);
      // Emptied first, so a page with the same title as the last one is said again
      setSaid('');
      timer = setTimeout(() => setSaid(document.title), ARRIVAL_DELAY_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [router]);

  return (
    <VisuallyHidden role="status" data-testid="page-arrival">
      {said}
    </VisuallyHidden>
  );
}
