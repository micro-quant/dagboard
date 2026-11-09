// The wires' colours: each state's is 3:1 or more against the graph's canvas, the page, in both
// schemes, with Mantine's greys and with the app's, as WCAG's non-text contrast asks of the lines
// that show which brick feeds which. The theme sets them, and a wire falls back to the light
// scheme's, which passes on both canvases.
import {
  DEFAULT_THEME,
  defaultCssVariablesResolver,
  mergeMantineTheme,
} from '@mantine/core';
import { describe, expect, it } from 'vitest';

import {
  WIRE_COLORS,
  wireColorVariable,
  wireColorVariables,
  wireLook,
  type WireState,
} from './wire-state.ts';

const STATES: WireState[] = ['queued', 'running', 'done', 'failed', 'idle'];

/** The app's greys, tinted with its teal (APP_GRAYS in app-shell's theme) */
const APP_GRAYS = [
  '#F4F7F7',
  '#EEF2F3',
  '#E2E8EA',
  '#DCE4E6',
  '#CBD6D9',
  '#9AA9AE',
  '#63757C',
  '#55676E',
  '#26373E',
  '#10212A',
] as const;

/** WCAG's relative luminance of a #rgb or #rrggbb colour */
function luminance(color: string): number {
  const hex =
    color.length === 4 ? `#${[...color.slice(1)].map((c) => c + c).join('')}` : color;
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

/** A scheme's variables, with Mantine's greys or the app's, and the wires' from the theme */
function resolver(scheme: 'light' | 'dark', grays?: readonly string[]) {
  const theme = mergeMantineTheme(
    DEFAULT_THEME,
    grays ? { colors: { gray: [...grays] as never } } : {}
  );
  const resolved = defaultCssVariablesResolver(theme);
  const variables: Record<string, string> = {
    ...resolved.variables,
    ...resolved[scheme],
    ...wireColorVariables(scheme),
  };
  const resolve = (css: string): string =>
    css.replace(
      /var\((--[\w-]+)(?:, ([^()]+(?:\([^()]*\))?))?\)/g,
      (_, name: string, fallback?: string) =>
        resolve(variables[name] ?? fallback!)
    );
  return resolve;
}

// The pages the graph draws on: Mantine's and the app's (singleuser/client/app/src/appearance.json)
const PAGES = {
  light: ['var(--mantine-color-body)', '#ffffff'],
  dark: ['var(--mantine-color-body)', '#161e22', '#1a2328'],
};

describe("the graph's wires", () => {
  it("take their colour from the theme's variable, else the light scheme's", () => {
    for (const state of STATES) {
      expect(wireLook(state).style.stroke).toBe(
        `var(${wireColorVariable(state)}, ${WIRE_COLORS.light[state]})`
      );
    }
  });

  it('keep the dark scheme as it was, and darken the light one', () => {
    expect(WIRE_COLORS.dark).toEqual({
      queued: 'var(--mantine-color-gray-5)',
      running: 'var(--mantine-color-orange-6)',
      done: 'var(--mantine-color-green-6)',
      failed: 'var(--mantine-color-red-6)',
      idle: 'var(--mantine-color-gray-5)',
    });
    expect(wireColorVariables('light')).toEqual({
      '--mq-graph-wire-queued': 'var(--mantine-color-gray-6)',
      '--mq-graph-wire-running': 'var(--mantine-color-orange-8)',
      '--mq-graph-wire-done': 'var(--mantine-color-green-8)',
      '--mq-graph-wire-failed': 'var(--mantine-color-red-6)',
      '--mq-graph-wire-idle': 'var(--mantine-color-gray-6)',
    });
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const [greys, grays] of [
      ["Mantine's", undefined],
      ["the app's", APP_GRAYS],
    ] as const) {
      it(`are 3:1 or more on the canvas in the ${scheme} scheme, with ${greys} greys`, () => {
        const resolve = resolver(scheme, grays);
        for (const page of PAGES[scheme]) {
          const canvas = resolve(page).toLowerCase();
          for (const state of STATES) {
            const stroke = resolve(wireLook(state).style.stroke).toLowerCase();
            expect(
              contrast(stroke, canvas),
              `${state} ${stroke} on ${canvas}`
            ).toBeGreaterThanOrEqual(3);
          }
        }
      });
    }
  }

  it("are 3:1 or more on either canvas with the light scheme's colours, where no theme sets them", () => {
    for (const scheme of ['light', 'dark'] as const) {
      const resolve = resolver(scheme, APP_GRAYS);
      for (const page of PAGES[scheme]) {
        const canvas = resolve(page).toLowerCase();
        for (const state of STATES) {
          const stroke = resolve(WIRE_COLORS.light[state]).toLowerCase();
          expect(
            contrast(stroke, canvas),
            `${state} ${stroke} on ${canvas}`
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });
});
