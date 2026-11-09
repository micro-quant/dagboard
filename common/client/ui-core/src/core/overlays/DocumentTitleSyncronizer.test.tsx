// @vitest-environment jsdom
// usePageTitle: a page names itself in the layout store while it's open, and clears its name as
// it goes, unless a page around it named itself since.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import useLayoutStore from '../hooks/useLayoutStore.ts';
import { usePageTitle } from './DocumentTitleSyncronizer.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  useLayoutStore.getState().setPageTitle('');
});

const pageTitle = () => useLayoutStore.getState().pageTitle;

function Titled({ title }: { title: string }) {
  usePageTitle(title);
  return null;
}

const render = (node: React.ReactNode) => {
  root ??= createRoot(document.createElement('div'));
  act(() => root!.render(node));
};

describe('usePageTitle', () => {
  it('names the page while it is open, and clears the name as it goes', () => {
    render(<Titled title="Page not found" />);
    expect(pageTitle()).toBe('Page not found');

    render(<Titled title="Dagboards" />);
    expect(pageTitle()).toBe('Dagboards');

    render(null);
    expect(pageTitle()).toBe('');
  });

  it('leaves the name of a page around it that named itself since', () => {
    // As studio's admin pages name themselves around the not-found page they show for a path they lack
    render(<Titled title="Page not found" />);
    act(() => useLayoutStore.getState().setPageTitle('Members & access'));

    render(null);
    expect(pageTitle()).toBe('Members & access');
  });
});
