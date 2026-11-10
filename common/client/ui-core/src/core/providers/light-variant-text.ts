import { getPrimaryShade, toRgba, type MantineTheme } from '@mantine/core';

/**
 * The colours whose light variant, such as an Alert's title and icon, or a light Badge's or
 * Button's label, the light scheme draws in their shade 9, whatever the appearance's
 * primary shade, as red text is: a lighter shade on the variant's tint is under WCAG AA's
 * 4.5:1. Each takes this much black, in percent, where its shade 9 is under it too, such as
 * yellow's 2.7:1.
 */
export const LIGHT_VARIANT_DARKENING = {
  gray: 0,
  red: 0,
  pink: 0,
  grape: 0,
  violet: 0,
  indigo: 0,
  blue: 0,
  cyan: 0,
  teal: 5,
  green: 11,
  lime: 19,
  yellow: 28,
  orange: 13,
} as const;

/** The light scheme's CSS variables for the light variants' text, from `LIGHT_VARIANT_DARKENING`. */
export const LIGHT_VARIANT_TEXT: Record<string, string> = Object.fromEntries(
  Object.entries(LIGHT_VARIANT_DARKENING).map(([color, black]) => [
    `--mantine-color-${color}-light-color`,
    black === 0
      ? `var(--mantine-color-${color}-9)`
      : `color-mix(in srgb, var(--mantine-color-${color}-9), black ${black}%)`,
  ])
);

/** WCAG's relative luminance of an opaque colour's red, green and blue, from 0 to 255 */
export function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG's contrast of two opaque colours, from their relative luminances */
export function contrast(a: number, b: number): number {
  const [light, dark] = a > b ? [a, b] : [b, a];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The light scheme's variable for the theme's primary colour's light variant, which
 * `LIGHT_VARIANT_DARKENING` can't list, since the appearance picks the colour and its shades: its
 * shade 9, as the others take, with as little black as brings it to WCAG AA's 4.5:1, and a little
 * over for the browser rounding the mix to whole channels, on the variant's tint, which is
 * Mantine's primary shade at a tenth over the light page. None for a primary that is one of
 * Mantine's own colours, which the list covers.
 */
export function primaryLightText(theme: MantineTheme): Record<string, string> {
  const color = theme.primaryColor;
  const shades = theme.colors[color];
  if (color in LIGHT_VARIANT_DARKENING || !shades) return {};
  const variable = `--mantine-color-${color}-light-color`;
  const { r, g, b } = toRgba(shades[getPrimaryShade(theme, 'light')]!);
  const tint = luminance([r, g, b].map((c) => c * 0.1 + 255 * 0.9));
  const text = toRgba(shades[9]!);
  for (let black = 0; black < 100; black += 1) {
    const kept = 1 - black / 100;
    const mixed = luminance([text.r, text.g, text.b].map((c) => c * kept));
    if (contrast(mixed, tint) >= 4.55) {
      return {
        [variable]:
          black === 0
            ? `var(--mantine-color-${color}-9)`
            : `color-mix(in srgb, var(--mantine-color-${color}-9), black ${black}%)`,
      };
    }
  }
  return { [variable]: 'black' };
}
