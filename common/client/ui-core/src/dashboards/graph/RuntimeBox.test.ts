// The compact graph's colours: each kind's box is a tint of its brick icon's colour,
// and the label on it, over the page, passes WCAG AA in both schemes, at every primary shade an
// appearance can pick, with Mantine's page and text and with the app's. So does a Link Brick's
// violet icon, on the page and on its box.
import {
  DEFAULT_THEME,
  defaultCssVariablesResolver,
  mergeMantineTheme,
} from '@mantine/core';
import { BRICK_COLORS } from '@microquant/ui-kit/core/icons/brick-icons.ts';
import { describe, expect, it } from 'vitest';

import { KIND_TINT, KIND_TINT_VARIABLE } from './runtime-box.ts';
import {
  KIND_BRICKS,
  kindColor,
  kindTint,
  type BoxKind,
} from './box-kind.ts';

type Rgba = [number, number, number, number];

/** A colour as Mantine writes one: #rgb, #rrggbb, or rgb() or rgba() */
function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
  if (hex) {
    const full =
      hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
    return [0, 2, 4]
      .map((at) => parseInt(full.slice(at, at + 2), 16))
      .concat(1) as Rgba;
  }
  const parts = /^rgba?\(([^)]+)\)$/.exec(color)?.[1];
  if (parts) {
    const [r, g, b, a = 1] = parts.split(',').map(Number);
    return [r!, g!, b!, a];
  }
  throw new Error(`Not a colour: ${color}`);
}

/** CSS's color-mix() in sRGB of two opaque colours, `share` of the first */
function mix([r, g, b]: Rgba, share: number, [mr, mg, mb]: Rgba): Rgba {
  return [
    r * share + mr * (1 - share),
    g * share + mg * (1 - share),
    b * share + mb * (1 - share),
    1,
  ];
}

/** A colour over an opaque one */
function over([r, g, b, a]: Rgba, [br, bg, bb]: Rgba): Rgba {
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a), 1];
}

/** WCAG's relative luminance */
function luminance([r, g, b]: Rgba): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr! + 0.7152 * lg! + 0.0722 * lb!;
}

function contrast(a: Rgba, b: Rgba): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

const KINDS = Object.keys(KIND_BRICKS) as BoxKind[];
const SHADES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/**
 * The colours of a scheme, at a primary shade, as the app's theme sets them, with the kinds'
 * colours and their tint's share: a CSS colour, with its variables resolved, over the page given,
 * or Mantine's
 */
function resolver(
  scheme: 'light' | 'dark',
  shade: (typeof SHADES)[number],
  page?: { body: string; text: string }
) {
  const theme = mergeMantineTheme(DEFAULT_THEME, {
    primaryShade: { light: shade, dark: shade },
  });
  const resolved = defaultCssVariablesResolver(theme);
  const variables: Record<string, string> = {
    ...resolved.variables,
    ...resolved[scheme],
    ...BRICK_COLORS[scheme],
    [KIND_TINT_VARIABLE]: KIND_TINT[scheme],
    ...(page && {
      '--mantine-color-body': page.body,
      '--mantine-color-text': page.text,
    }),
  };
  // Each var() in it by its value, or by its fallback where it has none
  const resolve = (css: string): string =>
    css.replace(
      /var\((--[\w-]+)(?:, ([^()]+))?\)/g,
      (_, name: string, fallback?: string) =>
        resolve(variables[name] ?? fallback!)
    );
  const color = (css: string): Rgba => {
    const value = resolve(css);
    const mixed = /^color-mix\(in srgb, (\S+) ([\d.]+)%, (\S+)\)$/.exec(value);
    return mixed
      ? mix(parse(mixed[1]!), Number(mixed[2]) / 100, parse(mixed[3]!))
      : parse(value);
  };
  const body = color('var(--mantine-color-body)');
  return {
    body,
    text: color('var(--mantine-color-text)'),
    color,
    /** A kind's box: its tint over the page */
    box: (kind: BoxKind) => over(color(kindTint(kind)), body),
  };
}

/**
 * The label's contrast on each kind's box, in a scheme, at a primary shade, over the page and in the
 * text colour given, or Mantine's
 */
function contrasts(
  scheme: 'light' | 'dark',
  shade: (typeof SHADES)[number],
  page?: { body: string; text: string }
): Record<BoxKind, number> {
  const { text, box } = resolver(scheme, shade, page);
  return Object.fromEntries(
    KINDS.map((kind) => [kind, contrast(text, box(kind))])
  ) as Record<BoxKind, number>;
}

// The app's page and text, its appearance's defaults (singleuser/client/app/src/appearance.json)
const APP_PAGE = {
  light: { body: '#ffffff', text: '#10212A' },
  dark: { body: '#161E22', text: '#DCE4E6' },
};

describe("the compact boxes' colours", () => {
  it("are each kind's brick icon's colour, from BRICK_COLORS, a Link Brick's its own violet", () => {
    expect(KIND_BRICKS).toEqual({
      inputWidget: 'input',
      function: 'logic',
      link: 'link',
      vizWidget: 'viz',
    });
    for (const kind of KINDS) {
      const variable = `--mq-${KIND_BRICKS[kind]}-brick-color`;
      expect(Object.keys(BRICK_COLORS.light)).toContain(variable);
      expect(Object.keys(BRICK_COLORS.dark)).toContain(variable);
      expect(kindColor(kind)).toBe(`var(${variable}, currentColor)`);
    }
    expect(kindTint('link')).toBe(
      'color-mix(in srgb, var(--mq-link-brick-color, currentColor) var(--mq-graph-kind-tint, 14%), var(--mantine-color-body))'
    );
  });

  for (const scheme of ['light', 'dark'] as const) {
    it(`tint each box with its brick icon's own colour, which the minimaps fill it with, in the ${scheme} scheme`, () => {
      const { body, color, box } = resolver(scheme, 6);
      const share = parseFloat(KIND_TINT[scheme]) / 100;
      for (const kind of KINDS) {
        const icon = color(
          BRICK_COLORS[scheme][`--mq-${KIND_BRICKS[kind]}-brick-color`]
        );
        expect(color(kindColor(kind)), kind).toEqual(icon);
        expect(box(kind), kind).toEqual(mix(icon, share, body));
      }
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    it(`keep the label's contrast at 4.5:1 or more in the ${scheme} scheme, at every primary shade`, () => {
      for (const shade of SHADES) {
        for (const page of [undefined, APP_PAGE[scheme]]) {
          const each = contrasts(scheme, shade, page);
          for (const kind of KINDS) {
            expect(
              each[kind],
              `${kind} at shade ${shade} on ${page ? "the app's" : "Mantine's"} page`
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    it(`tell the kinds apart: each is a different colour on the page in the ${scheme} scheme`, () => {
      const { box } = resolver(scheme, 6);
      const tints = KINDS.map((kind) => box(kind).join());
      expect(new Set(tints).size).toBe(KINDS.length);
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    it(`keep a Link Brick's icon at 3:1 or more on the page and on its box in the ${scheme} scheme, at every primary shade`, () => {
      const icon = BRICK_COLORS[scheme]['--mq-link-brick-color'];
      for (const shade of SHADES) {
        for (const page of [undefined, APP_PAGE[scheme]]) {
          const { body, color, box } = resolver(scheme, shade, page);
          const where = `at shade ${shade} on ${page ? "the app's" : "Mantine's"} page`;
          expect(contrast(color(icon), body), where).toBeGreaterThanOrEqual(3);
          expect(
            contrast(color(icon), box('link')),
            `${where}, on its box`
          ).toBeGreaterThanOrEqual(3);
        }
      }
    });
  }
});
