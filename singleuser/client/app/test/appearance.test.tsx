// @vitest-environment jsdom
// dagboard.ai's look: the appearance's defaults are the approved visuals' (canvas),
// with a primary palette from its teal, its corners, Geist and Geist Mono, its chart colors, its
// shadows in the ink and its buttons: primary ink with white text, secondary outlined and subtle
// text only, with a teal focus ring. The canvas is light only, so the dark scheme's roles are derived, and checked here
// for contrast, as is the tagline's key word. The Appearance editor still overrides each. The fonts' files are in app-shell's fonts.test.ts.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Button, defaultCssVariablesResolver, useMantineTheme, type MantineTheme } from '@mantine/core';
import { defaultValuesOf } from '@microquant/ui-core/core/appearance/default-values.ts';
import { renderWithAppearance } from '@microquant/ui-core/core/appearance/render-with-appearance.tsx';
import { type ChartOptions, useChartTheme } from '@microquant/widgets/shared/chart-theme.ts';
import chroma from 'chroma-js';
import { afterEach, describe, expect, it } from 'vitest';
import { DARK as SIDEBAR_DARK, LIGHT as SIDEBAR_LIGHT } from '@microquant/app-shell/sidebar/Sidebar.tsx';
import { APP_THEME } from '@microquant/app-shell/theme.ts';
import { APP_APPEARANCE } from '../src/appearance.ts';

type Scheme = 'light' | 'dark';

let theme: MantineTheme | undefined;
let charts: ChartOptions | undefined;
let unmount: (() => void) | undefined;

function Readers() {
  theme = useMantineTheme();
  charts = useChartTheme().withoutColorAxis;
  return (
    <>
      <Button data-role="primary">Save</Button>
      <Button data-role="secondary" variant="default">
        Cancel
      </Button>
      <Button data-role="subtle" variant="subtle">
        Later
      </Button>
    </>
  );
}

/** Renders the readers with the app's defaults, and `styles` stored as the appearance, if given. */
async function render(colorScheme: Scheme, styles?: Record<string, unknown>) {
  const rendered = await renderWithAppearance(<Readers />, {
    defaults: APP_APPEARANCE,
    appearance: styles && { styles: styles as never },
    colorScheme,
  });
  unmount = rendered.unmount;
  return rendered.container;
}

afterEach(() => {
  unmount?.();
  unmount = undefined;
  theme = undefined;
  charts = undefined;
});

/**
 * The CSS variables of `scheme`, as the page has them: Mantine's for the theme, under those that
 * its style element sets, which hold the appearance's own.
 */
function variables(scheme: Scheme): Map<string, string> {
  const defaults = defaultCssVariablesResolver(theme!);
  const set = new Map<string, string>([...Object.entries(defaults.variables), ...Object.entries(defaults[scheme])]);
  const css = [...document.querySelectorAll('style[data-mantine-styles]')].map(({ textContent }) => textContent).join('\n');
  // A rule's selectors are a list, such as ":root, :host" since Mantine 9
  const block = (selector: string) => {
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!selectors!.split(',').some((one) => one.trim() === selector)) continue;
      for (const [, name, value] of body!.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) set.set(name!, value!.trim());
    }
  };
  block(':root');
  block(`:root[data-mantine-color-scheme="${scheme}"]`);
  return set;
}

/** A CSS value with its variables replaced by theirs, in `scheme`. */
function resolve(value: string, scheme: Scheme, set = variables(scheme)): string {
  return value.replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
    const inner = set.get(name);
    if (inner === undefined) throw new Error(`${name} isn't set in ${scheme}`);
    return resolve(inner, scheme, set);
  });
}

/** A button's background and text color, in `scheme`. */
function buttonColors(container: HTMLElement, role: string, scheme: Scheme) {
  const button = container.querySelector<HTMLElement>(`[data-role="${role}"]`)!;
  const read = (name: string) => resolve(button.style.getPropertyValue(name), scheme);
  return { background: read('--button-bg'), color: read('--button-color'), border: read('--button-bd') };
}

const px = (rem: string) => parseFloat(rem) * 16;

describe("the app's default appearance", () => {
  it('has a primary palette from the canvas\'s teal, which links, selection and the focus ring show in both schemes', async () => {
    for (const scheme of ['light', 'dark'] as const) {
      await render(scheme);
      expect(chroma(resolve('var(--mantine-primary-color-filled)', scheme)).hex()).toBe('#1f7a7f');
      unmount?.();
    }
    expect(theme?.primaryColor).toBe('customPrimary');
  });

  it("has the canvas's corners: about 10 px on controls, 14 px on cards and 19 px on dialogs", async () => {
    await render('light');

    expect(theme?.defaultRadius).toBe('md');
    expect(px(theme!.radius.md)).toBeCloseTo(9.6);
    expect(px(theme!.radius.lg)).toBeCloseTo(14.4);
    expect(px(theme!.radius.xl)).toBeCloseTo(19.2);
    expect(theme?.components.Card?.defaultProps).toMatchObject({ radius: 'lg' });
    expect(theme?.components.Modal?.defaultProps).toMatchObject({ radius: 'xl' });
    // A checkbox stays a square, not a circle
    expect(theme?.components.Checkbox?.defaultProps).toMatchObject({ radius: 'sm' });
  });

  it('sets text in Geist, headings too, and code in Geist Mono, before the system fonts', async () => {
    await render('light');

    expect(theme?.fontFamily).toMatch(/^Geist, -apple-system, /);
    expect(theme?.headings.fontFamily).toBe(theme?.fontFamily);
    expect(theme?.fontFamilyMonospace).toMatch(/^Geist Mono, ui-monospace, /);
  });

  it("draws charts in the canvas's teal, amber and blue, then a rose, so that the first four hues differ, then their light and deep shades", async () => {
    await render('light');

    expect(charts?.colors).toEqual(['#2F8F94', '#D9822B', '#5D7CC4', '#B85C82', '#5FB3B7', '#E5A04A', '#98AEDE', '#155E62', '#9A5B0C', '#3D5A9E']);
  });

  it('casts shadows in the ink, as the canvas does, not in black', async () => {
    await render('light');

    for (const size of ['xs', 'sm', 'md', 'lg', 'xl'] as const) {
      expect(theme!.shadows[size]).toContain('rgba(16, 33, 42, ');
      expect(theme!.shadows[size]).not.toContain('rgba(0, 0, 0, ');
    }
  });

  it('has ink and secondary text on white, and derives the same roles for dark, each at least 4.5:1', async () => {
    for (const scheme of ['light', 'dark'] as const) {
      await render(scheme);
      const body = resolve('var(--mantine-color-body)', scheme);
      expect(chroma.contrast(resolve('var(--mantine-color-text)', scheme), body)).toBeGreaterThanOrEqual(7);
      expect(chroma.contrast(resolve('var(--mantine-color-dimmed)', scheme), body)).toBeGreaterThanOrEqual(4.5);
      // The focus ring, against the page
      expect(chroma.contrast(resolve('var(--mantine-primary-color-filled)', scheme), body)).toBeGreaterThanOrEqual(3);
      unmount?.();
    }
    await render('light');
    expect(chroma(resolve('var(--mantine-color-text)', 'light')).hex()).toBe('#10212a');
    expect(chroma(resolve('var(--mantine-color-dimmed)', 'light')).hex()).toBe('#55676e');
  });

  it("sets the tagline's key word in the logo's teal, darker in light, at least 4.5:1 on the page in both schemes", async () => {
    const css = readFileSync(createRequire(import.meta.url).resolve('@microquant/app-shell/theme.css'), 'utf8');
    const key = (scheme: Scheme) => new RegExp(`\\[data-mantine-color-scheme='${scheme}'\\]\\s*\\{[^}]*--app-key:\\s*([^;]+);`).exec(css)?.[1];
    expect([key('light'), key('dark')]).toEqual(['#24767a', '#6ac4c9']);
    for (const scheme of ['light', 'dark'] as const) {
      await render(scheme);
      expect(chroma.contrast(key(scheme)!, resolve('var(--mantine-color-body)', scheme))).toBeGreaterThanOrEqual(4.5);
      unmount?.();
    }
  });

  it('outlines every dialog against the dimmed page behind it, at least 3:1 against both in dark, where the two are almost alike', async () => {
    const css = readFileSync(createRequire(import.meta.url).resolve('@microquant/app-shell/theme.css'), 'utf8');
    const border = (scheme: Scheme) => new RegExp(`\\[data-mantine-color-scheme='${scheme}'\\]\\s*\\{[^}]*--app-dialog-border:\\s*([^;]+);`).exec(css)?.[1];
    const modal = APP_THEME.components!.Modal!;
    // An outline just outside the edge, which adds nothing to the dialog's size, as a border would,
    // and which the dialog's own panes can't paint over
    expect(modal.styles).toMatchObject({
      content: { '&&': { outline: expect.stringMatching(/^1px solid var\(--app-dialog-border\b/), outlineOffset: 0 } },
    });
    expect((modal.styles as { content: Record<string, object> }).content['&&']).not.toHaveProperty('border');
    const { color: ink, backgroundOpacity } = (modal.defaultProps as { overlayProps: { color: string; backgroundOpacity: number } }).overlayProps;
    for (const scheme of ['light', 'dark'] as const) {
      await render(scheme);
      const dialog = resolve('var(--mantine-color-body)', scheme);
      // The page behind a dialog is the same colour, under the overlay's ink
      const dim = chroma.mix(dialog, ink, backgroundOpacity, 'rgb').hex();
      const line = resolve(border(scheme)!, scheme);
      if (scheme === 'dark') {
        expect(chroma.contrast(dialog, dim)).toBeLessThan(1.2);
        expect(chroma.contrast(line, dialog)).toBeGreaterThanOrEqual(3);
        expect(chroma.contrast(line, dim)).toBeGreaterThanOrEqual(3);
      } else {
        // The white dialog already stands out from the dim, and the border draws a fine line round it
        expect(chroma.contrast(dialog, dim)).toBeGreaterThanOrEqual(2.5);
        expect(chroma.contrast(line, dialog)).toBeGreaterThanOrEqual(1.4);
      }
      unmount?.();
    }
  });
});

describe("the app's buttons", () => {
  it('make the primary one ink with white text in light, and teal with white text in dark, each at least 4.5:1', async () => {
    const light = buttonColors(await render('light'), 'primary', 'light');
    expect(chroma(light.background).hex()).toBe('#10212a');
    expect(chroma.contrast(light.color, light.background)).toBeGreaterThanOrEqual(4.5);
    unmount?.();

    const dark = buttonColors(await render('dark'), 'primary', 'dark');
    expect(chroma(dark.background).hex()).toBe('#1f7a7f');
    expect(chroma.contrast(dark.color, dark.background)).toBeGreaterThanOrEqual(4.5);
  });

  it('outline the secondary one and leave the subtle one as text', async () => {
    const container = await render('light');

    const secondary = buttonColors(container, 'secondary', 'light');
    expect(secondary.border).toMatch(/ solid #DCE4E6$/);
    const subtle = buttonColors(container, 'subtle', 'light');
    expect(subtle.background).toBe('transparent');
    expect(chroma(subtle.color).hex()).toBe('#10212a');
  });
});

describe("the app's small text", () => {
  /** `color` over `background`, as a tint with an alpha shows on it. */
  const over = (color: string, background: string) => {
    const tint = chroma(color);
    return chroma.mix(background, tint.alpha(1), tint.alpha(), 'rgb').hex();
  };

  it("has the sidebar's muted text at least 4.5:1 on its panel, its rows' hover and its search field, in both schemes", async () => {
    for (const [scheme, colors] of [['light', SIDEBAR_LIGHT], ['dark', SIDEBAR_DARK]] as const) {
      await render(scheme);
      const muted = resolve(colors['--sidebar-muted'], scheme);
      for (const name of ['--sidebar-panel', '--sidebar-hover', '--sidebar-field'] as const) {
        expect(chroma.contrast(muted, resolve(colors[name], scheme)), `${name} in ${scheme}`).toBeGreaterThanOrEqual(4.5);
      }
      unmount?.();
    }
  });

  it("has red text, as Delete's menu items show it, at least 4.5:1 on a menu in both schemes, whatever the primary shade", async () => {
    const menus = [['light', 'var(--mantine-color-white)'], ['dark', 'var(--mantine-color-dark-6)']] as const;
    // The app's shade, 9, and studio's, 5, whose red Mantine's red text would follow
    for (const shade of [9, 5]) {
      for (const [scheme, menu] of menus) {
        await render(scheme, { ...defaultValuesOf(APP_APPEARANCE.fields), primaryShadeLight: shade, primaryShadeDark: shade });
        const ratio = chroma.contrast(resolve('var(--mantine-color-red-text)', scheme), resolve(menu, scheme));
        expect(ratio, `shade ${shade} in ${scheme}`).toBeGreaterThanOrEqual(4.5);
        unmount?.();
      }
    }
  });

  it("has the primary's text colour, as the Pro page's and the welcome's teal text use it, at least 4.5:1 on the page in both schemes", async () => {
    for (const scheme of ['light', 'dark'] as const) {
      await render(scheme);
      const ratio = chroma.contrast(resolve('var(--mantine-color-anchor)', scheme), resolve('var(--mantine-color-body)', scheme));
      expect(ratio, scheme).toBeGreaterThanOrEqual(4.5);
      // The fill, a button's, isn't text: it's under 4.5:1 on the dark page
      if (scheme === 'dark') {
        expect(chroma.contrast(resolve('var(--mantine-primary-color-filled)', scheme), resolve('var(--mantine-color-body)', scheme))).toBeLessThan(4.5);
      }
      unmount?.();
    }
  });

  it("has the error banner's links at least 4.5:1 on its red tint, in light", async () => {
    const css = readFileSync(createRequire(import.meta.url).resolve('@microquant/app-shell/theme.css'), 'utf8');
    const key = /\[data-mantine-color-scheme='light'\]\s*\{[^}]*--app-key:\s*([^;]+);/.exec(css)![1]!;
    await render('light');
    const tint = over(resolve('var(--mantine-color-red-light)', 'light'), resolve('var(--mantine-color-body)', 'light'));
    expect(chroma.contrast(key, tint)).toBeGreaterThanOrEqual(4.5);
    // On the tint as axe found it on the dagboard's page
    expect(chroma.contrast(key, '#FAEAEA')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the Appearance editor', () => {
  it('still overrides each default', async () => {
    const container = await render('light', {
      ...defaultValuesOf(APP_APPEARANCE.fields),
      primaryColor: '#ff0000',
      lightButtonColor: '#123456',
      radiusScale: 1,
      fontFamily: 'Arial',
      monoFontFamily: 'monospace',
      graphColors: ['#111111', '#222222'],
    });

    expect(theme?.colors.customPrimary).toContain('#ff0000');
    expect(chroma(buttonColors(container, 'primary', 'light').background).hex()).toBe('#123456');
    expect(px(theme!.radius.md)).toBe(24);
    expect(theme?.fontFamily).toBe('Arial');
    expect(theme?.fontFamilyMonospace).toBe('monospace');
    expect(charts?.colors).toEqual(['#111111', '#222222']);
  });
});
