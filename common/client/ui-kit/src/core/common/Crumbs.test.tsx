// @vitest-environment jsdom
// A breadcrumb trail is a navigation landmark holding an ordered list of its parts, the last the
// current page, whose separators a screen reader skips: it reads "Breadcrumb, navigation, list,
// 2 items", rather than the parts and a "slash" between them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { Crumbs, type Crumb } from './Crumbs.tsx';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

function render(crumbs: Crumb[]): HTMLElement {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <Crumbs crumbs={crumbs} />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return container;
}

const home: Crumb = { key: 'home', content: <a href="/">Home</a>, flex: '0 2 auto', minWidth: '2.5em' };
const folder: Crumb = { key: 'folder', content: <a href="/reports">Reports</a> };
const page: Crumb = { key: 'page', content: <p>Q3</p> };

describe('a breadcrumb trail', () => {
  it('is a navigation landmark named Breadcrumb, holding an ordered list with an item per part', () => {
    const container = render([home, folder, page]);

    const nav = container.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('Breadcrumb');
    const items = [...nav.querySelectorAll(':scope > ol > li')];
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.querySelector('a, p')!.textContent)).toEqual([
      'Home',
      'Reports',
      'Q3',
    ]);
  });

  it('marks its last part, and only that, as the current page', () => {
    const container = render([home, folder, page]);

    const items = [...container.querySelectorAll('li')];
    expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([null, null, 'page']);
  });

  it('draws a separator before every part but the first, hidden from screen readers', () => {
    const container = render([home, folder, page]);

    const items = [...container.querySelectorAll('li')];
    const separators = items.map((item) => item.querySelector('[aria-hidden="true"]'));
    expect(separators[0]).toBeNull();
    expect(separators.slice(1).map((s) => s?.textContent)).toEqual(['/', '/']);
    // Nothing a screen reader reads says "slash"
    const read = (element: Element): string =>
      element.getAttribute('aria-hidden') === 'true'
        ? ''
        : [...element.childNodes]
            .map((child) => (child instanceof Element ? read(child) : child.textContent))
            .join('');
    expect(read(container.querySelector('nav')!)).toBe('HomeReportsQ3');
  });

  it('gives each part its own share of the width, as a flex item of the trail', () => {
    const container = render([home, page]);

    const [first, last] = [...container.querySelectorAll('li')];
    expect(first!.style.flex).toBe('0 2 auto');
    expect(first!.style.minWidth).toBe('2.5em');
    expect(last!.style.flex).toBe('');
  });
});
