import { useLayoutEffect } from 'react';
import { useDocumentTitle } from '@mantine/hooks';

import { useDefaultAppearance } from '../appearance/AppearanceProvider.tsx';
import { useAppearance } from '../appearance/hooks/useAppearance.ts';
import useLayoutStore from '../hooks/useLayoutStore.ts';

/**
 * The browser tab's title: the page's name, which the page sets in the layout store as it opens,
 * such as a dagboard's or a brick's, before the edition's name, or the edition's name alone. A
 * screen reader says it as the first page loads, PageArrival as a link opens another, and the tab
 * strip, history and bookmarks tell pages apart by it.
 */
export const DocumentTitleSyncronizer = () => {
  // ** global state ** //
  const { name } = useAppearance('branding');
  const { branding } = useDefaultAppearance();
  const page = useLayoutStore((state) => state.pageTitle);
  // ** local state ** //

  // ** local vars ** //
  const edition = name ? (name as string) : branding.title;
  const shown = page.trim();

  // ** handlers ** //

  // ** effects ** //
  // A page whose name says the edition's already, as About's, isn't named twice
  useDocumentTitle(
    !shown ? edition : shown.includes(edition) ? shown : `${shown} · ${edition}`
  );
  return null;
};

/**
 * Names the page in the browser tab while it's open, `title` before the edition's name, as a
 * dagboard's and a brick's pages do; an empty `title` leaves the edition's name alone.
 */
export function usePageTitle(title: string) {
  const setPageTitle = useLayoutStore((state) => state.setPageTitle);
  // Before the first paint, as the dagboard's and brick's pages set theirs, and cleared on leaving,
  // unless a page around it named itself since, as one that shows the not-found page inside it
  useLayoutEffect(() => {
    setPageTitle(title);
    return () => {
      if (useLayoutStore.getState().pageTitle === title) setPageTitle('');
    };
  }, [title, setPageTitle]);
}
