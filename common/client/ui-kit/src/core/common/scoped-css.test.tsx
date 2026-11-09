// @vitest-environment jsdom
// jsdom provides the document Emotion inserts its styles into.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CommonInjectedStylesWrapper } from './CommonInjectedStylesWrapper.tsx';
import { scopedCss } from './scoped-css.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('scopedCss', () => {
  it('keeps CSS whose rules are all for the box as it is', () => {
    const css =
      'color: red; .title { font-weight: bold } &:hover { color: blue } ' +
      '@media (max-width: 600px) { .title { display: none } } ' +
      '@keyframes spin { from { opacity: 0 } to { opacity: 1 } } ' +
      '.title::after { content: "}" }';
    expect(scopedCss(css)).toBe(css);
    expect(scopedCss('')).toBe('');
  });

  it('drops the rules after a closing brace too many, and keeps those for the box', () => {
    const css = 'color: red; .title { font-weight: bold } } body { display: none } p { margin: 0 }';
    const scoped = scopedCss(css);
    expect(scoped).toContain('&{color:red;}');
    expect(scoped).toContain('& .title{font-weight:bold;}');
    expect(scoped).not.toContain('body');
    expect(scoped).not.toContain('margin');
  });

  it("keeps rules for the box in a context, and drops those for the box's siblings or parents", () => {
    const scoped = scopedCss(
      "[data-mantine-color-scheme='dark'] & { color: white } " +
        '& > .a + .b { color: green } ' +
        '& + p { color: red } & ~ div { color: red } body:has(&) { color: red }'
    );
    expect(scoped).toContain("[data-mantine-color-scheme='dark'] &{color:white;}");
    expect(scoped).toContain('&>.a+.b{color:green;}');
    expect(scoped).not.toContain('red');
  });

  it('keeps a media block for the box, and drops the rules for the page after it', () => {
    const scoped = scopedCss(
      '@media all { .a { color: red } } } @media all { body { color: blue } }'
    );
    expect(scoped).toContain('@media all{& .a{color:red;}}');
    expect(scoped).not.toContain('blue');
  });

  it('drops the at-rules that apply to the whole page, even inside its block', () => {
    const scoped = scopedCss(
      'color: red; @font-face { font-family: Inter; src: url(x.woff) } ' +
        '@import url(other.css); @page { margin: 0 }'
    );
    expect(scoped).toContain('&{color:red;}');
    expect(scoped).not.toMatch(/font-face|Inter|import|page/);
  });
});

describe('CommonInjectedStylesWrapper', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  // The selectors of every rule the page's style sheets hold
  const pageSelectors = () =>
    [...document.querySelectorAll('style')].flatMap((style) =>
      [...(style.sheet?.cssRules ?? [])].map((rule) =>
        rule instanceof CSSStyleRule ? rule.selectorText : rule.cssText
      )
    );

  it("styles the box with its CSS, and nothing outside it, whatever braces it holds", () => {
    act(() =>
      root.render(
        <MantineProvider>
          <CommonInjectedStylesWrapper cssString="color: rgb(1, 2, 3); } body { background: red } .x {">
            <span>Inside</span>
          </CommonInjectedStylesWrapper>
        </MantineProvider>
      )
    );
    const box = container.querySelector<HTMLElement>('#styled-box')!;
    expect(getComputedStyle(box).color).toBe('rgb(1, 2, 3)');
    expect(pageSelectors().some((selector) => /^body\b/.test(selector))).toBe(false);
    expect(getComputedStyle(document.body).backgroundColor).not.toBe('red');
  });
});
