import {
  defaultVariantColorsResolver,
  getAutoContrastValue,
  getPrimaryShade,
  parseThemeColor,
  toRgba,
  type MantineTheme,
  type VariantColorsResolver,
} from "@mantine/core";

import { contrast, luminance } from "./light-variant-text.ts";

// WCAG AA's 4.5:1 for text, and a little over for the browser rounding a mix to whole channels
const AA = 4.55;

const channels = (color: string): number[] => {
  const { r, g, b } = toRgba(color);
  return [r, g, b];
};

/**
 * How much of `toward`, in percent, `color` takes, as CSS's `color-mix(in srgb, …)` mixes it, for
 * as little as brings it to AA on `background`: 0 where it passes already, 100 where only `toward`
 * itself does.
 */
function mixToAA(
  color: string,
  background: string,
  toward: "black" | "white",
): number {
  const page = luminance(channels(background));
  const own = channels(color);
  const end = toward === "black" ? 0 : 255;
  for (let mixed = 0; mixed < 100; mixed += 1) {
    const kept = 1 - mixed / 100;
    const text = luminance(own.map((c) => c * kept + end * (1 - kept)));
    if (contrast(text, page) >= AA) return mixed;
  }
  return 100;
}

/** `variable` with `percent` of `toward` mixed in, or `variable` itself for none. */
const mixedWith = (
  variable: string,
  toward: "black" | "white",
  percent: number,
): string =>
  percent === 0
    ? variable
    : `color-mix(in srgb, ${variable}, ${toward} ${percent}%)`;

/**
 * The text colour on the primary's filled shade in `scheme`: the theme's white, as Mantine draws
 * it, where it passes AA, else whichever of its white and black has more contrast, as on a light
 * brand colour such as yellow.
 */
function filledText(theme: MantineTheme, scheme: "light" | "dark"): string {
  const filled = luminance(
    channels(
      theme.colors[theme.primaryColor]![getPrimaryShade(theme, scheme)]!,
    ),
  );
  const white = contrast(luminance(channels(theme.white)), filled);
  const black = contrast(luminance(channels(theme.black)), filled);
  return white >= AA || white >= black
    ? "var(--mantine-color-white)"
    : "var(--mantine-color-black)";
}

/**
 * The primary colour's text variables, which follow the colour and shades the appearance picks:
 * links, in Mantine's shade for them, darkened on the light page or lightened on the dark one only
 * as much as it takes to pass AA, so they keep the brand's hue, and the text on its filled shade.
 */
export function primaryText(theme: MantineTheme): {
  light: Record<string, string>;
  dark: Record<string, string>;
} {
  const color = theme.primaryColor;
  const shades = theme.colors[color];
  if (!shades) return { light: {}, dark: {} };
  const lightShade = getPrimaryShade(theme, "light");
  return {
    light: {
      "--mantine-color-anchor": mixedWith(
        `var(--mantine-color-${color}-${lightShade})`,
        "black",
        mixToAA(shades[lightShade]!, theme.white, "black"),
      ),
      "--mantine-primary-color-contrast": filledText(theme, "light"),
    },
    dark: {
      "--mantine-color-anchor": mixedWith(
        `var(--mantine-color-${color}-4)`,
        "white",
        mixToAA(shades[4]!, theme.colors.dark[7]!, "white"),
      ),
      "--mantine-primary-color-contrast": filledText(theme, "dark"),
    },
  };
}

/**
 * Mantine's variant colours, with a filled primary's text, as a Button's, Badge's, ActionIcon's or
 * ThemeIcon's label, in the primary's contrast colour, which `primaryText` sets for each scheme,
 * where Mantine draws it white whatever the colour.
 */
export const primaryContrastVariantColors: VariantColorsResolver = (input) => {
  const colors = defaultVariantColorsResolver(input);
  if (input.variant !== "filled" || input.autoContrast) return colors;
  return isPrimaryFill(input.theme, input.color ?? input.theme.primaryColor)
    ? { ...colors, color: "var(--mantine-primary-color-contrast)" }
    : colors;
};

/** Whether `color`, a component's colour, is the primary's filled shade: the primary's name, with no shade of its own. */
function isPrimaryFill(theme: MantineTheme, color: string): boolean {
  const parsed = parseThemeColor({ color, theme });
  return (
    parsed.isThemeColor &&
    parsed.color === theme.primaryColor &&
    parsed.shade === undefined
  );
}

/**
 * The text colour of a component that draws its label on its colour's fill without Mantine's variant
 * colours, as an Indicator's label or Pagination's current page, where Mantine draws it white
 * whatever the colour: the primary's contrast colour on the primary's fill, as a filled Button's
 * label, else Mantine's own. A component in another colour or shade, or with `autoContrast`, keeps
 * Mantine's.
 */
export function primaryFillText(
  theme: MantineTheme,
  props: { color?: string; autoContrast?: boolean },
): string | undefined {
  if (getAutoContrastValue(props.autoContrast, theme)) return undefined;
  return isPrimaryFill(theme, props.color ?? theme.primaryColor)
    ? "var(--mantine-primary-color-contrast)"
    : undefined;
}
