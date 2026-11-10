// The primary colour's links and filled labels pass WCAG AA's 4.5:1 for any colour and shade an
// appearance can pick, such as a light brand yellow, and keep the brand's hue, while the default
// teal stays as Mantine draws it.
import {
  DEFAULT_THEME,
  mergeMantineTheme,
  v8CssVariablesResolver,
  type MantineTheme,
} from "@mantine/core";
import { normalColorPalette } from "@microquant/widgets/shared/utils/colors-util.ts";
import { describe, expect, it } from "vitest";

import {
  primaryContrastVariantColors,
  primaryFillText,
  primaryText,
} from "./primary-contrast.ts";

type Rgb = [number, number, number];

function parse(color: string): Rgb {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  if (short)
    return parse(
      `#${short
        .slice(1)
        .map((digit) => digit + digit)
        .join("")}`,
    );
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) throw new Error(`Not a colour: ${color}`);
  return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

// The app's teal, light brand colours that fail on white, dark ones that fail on the dark page,
// and the ends
const PRIMARIES = [
  "#1F7A7F",
  "#fab005",
  "#ffd43b",
  "#40c057",
  "#94d82d",
  "#ff922b",
  "#22b8cf",
  "#e64980",
  "#228be6",
  "#7950f2",
  "#1a237e",
  "#000000",
  "#ffffff",
];
const SHADES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const withPrimary = (primary: string, shade: number): MantineTheme =>
  mergeMantineTheme(DEFAULT_THEME, {
    colors: { customPrimary: normalColorPalette(primary) },
    primaryColor: "customPrimary",
    primaryShade: { light: shade as 9, dark: shade as 9 },
  });

/** The colour a scheme's variable comes to, with Mantine's variables and the app's over them. */
function resolved(
  theme: MantineTheme,
  scheme: "light" | "dark",
  variable: string,
): Rgb {
  const mantine = v8CssVariablesResolver(theme);
  const variables: Record<string, string> = {
    ...mantine.variables,
    ...mantine[scheme],
    ...primaryText(theme)[scheme],
  };
  const resolve = (css: string): Rgb => {
    const named = /^var\((--[\w-]+)\)$/.exec(css)?.[1];
    if (named) return resolve(variables[named]!);
    const mixed =
      /^color-mix\(in srgb, (var\(--[\w-]+\)), (black|white) (\d+)%\)$/.exec(
        css,
      );
    if (mixed) {
      const end = mixed[2] === "black" ? 0 : 255;
      const share = Number(mixed[3]) / 100;
      return resolve(mixed[1]!).map(
        (c) => c * (1 - share) + end * share,
      ) as Rgb;
    }
    return parse(css);
  };
  return resolve(`var(${variable})`);
}

const page = (theme: MantineTheme, scheme: "light" | "dark") =>
  parse(scheme === "light" ? theme.white : theme.colors.dark[7]!);

const filled = (theme: MantineTheme, scheme: "light" | "dark") =>
  resolved(theme, scheme, "--mantine-primary-color-filled");

describe("the primary colour's links", () => {
  it.each(PRIMARIES)(
    "pass AA for %s on the page in both schemes at every primary shade",
    (primary) => {
      for (const shade of SHADES) {
        const theme = withPrimary(primary, shade);
        for (const scheme of ["light", "dark"] as const) {
          const link = resolved(theme, scheme, "--mantine-color-anchor");
          expect(
            contrast(link, page(theme, scheme)),
            `${primary} at ${shade}, ${scheme}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    },
  );

  it("darken a light brand colour no more than they need, so it keeps its hue", () => {
    const theme = withPrimary("#fab005", 9);
    const shade = parse(theme.colors.customPrimary![9]!);
    // Mantine's own, the shade itself, is 3.0:1 on white
    expect(contrast(shade, page(theme, "light"))).toBeLessThan(4.5);
    const link = primaryText(theme).light["--mantine-color-anchor"]!;
    const black = Number(
      /^color-mix\(in srgb, var\(--mantine-color-customPrimary-9\), black (\d+)%\)$/.exec(
        link,
      )?.[1],
    );
    expect(black).toBeGreaterThan(0);
    const lessBlack = shade.map((c) => c * (1 - (black - 1) / 100)) as Rgb;
    expect(contrast(lessBlack, page(theme, "light"))).toBeLessThan(4.55);
  });

  it("leave the app's teal as Mantine draws it, in both schemes", () => {
    const text = primaryText(withPrimary("#1F7A7F", 9));
    expect(text.light["--mantine-color-anchor"]).toBe(
      "var(--mantine-color-customPrimary-9)",
    );
    expect(text.dark["--mantine-color-anchor"]).toBe(
      "var(--mantine-color-customPrimary-4)",
    );
  });
});

describe("the text on the primary's filled shade", () => {
  it.each(PRIMARIES)(
    "passes AA for %s where white or black can, and otherwise takes the one with more contrast",
    (primary) => {
      for (const shade of SHADES) {
        const theme = withPrimary(primary, shade);
        for (const scheme of ["light", "dark"] as const) {
          const fill = filled(theme, scheme);
          const text = resolved(
            theme,
            scheme,
            "--mantine-primary-color-contrast",
          );
          const best = Math.max(
            contrast(parse(theme.white), fill),
            contrast(parse(theme.black), fill),
          );
          const at = `${primary} at ${shade}, ${scheme}`;
          expect(contrast(text, fill), at).toBeGreaterThanOrEqual(
            Math.min(4.5, best),
          );
        }
      }
    },
  );

  it("is black on a light brand yellow, and white on the app’s teal", () => {
    expect(
      primaryText(withPrimary("#fab005", 9)).light[
        "--mantine-primary-color-contrast"
      ],
    ).toBe("var(--mantine-color-black)");
    const teal = primaryText(withPrimary("#1F7A7F", 9));
    expect(teal.light["--mantine-primary-color-contrast"]).toBe(
      "var(--mantine-color-white)",
    );
    expect(teal.dark["--mantine-primary-color-contrast"]).toBe(
      "var(--mantine-color-white)",
    );
  });

  it("labels a filled primary Button, Badge or ActionIcon with it, and leaves other colours and variants as Mantine has them", () => {
    const theme = withPrimary("#fab005", 9);
    // Mantine passes a component's colour, or the primary for none
    const colorOf = (color: string, variant: string) =>
      primaryContrastVariantColors({ color, theme, variant }).color;

    expect(colorOf("customPrimary", "filled")).toBe(
      "var(--mantine-primary-color-contrast)",
    );
    expect(colorOf("red", "filled")).toBe("var(--mantine-color-white)");
    expect(colorOf("customPrimary.3", "filled")).toBe(
      "var(--mantine-color-white)",
    );
    expect(colorOf("customPrimary", "light")).toBe(
      "var(--mantine-color-customPrimary-light-color)",
    );
  });

  it("labels an Indicator or Pagination on the primary with it, for no colour or the primary's name, and leaves others to Mantine", () => {
    const theme = withPrimary("#fab005", 9);

    expect(primaryFillText(theme, {})).toBe(
      "var(--mantine-primary-color-contrast)",
    );
    expect(primaryFillText(theme, { color: "customPrimary" })).toBe(
      "var(--mantine-primary-color-contrast)",
    );
    expect(primaryFillText(theme, { color: "red" })).toBeUndefined();
    expect(
      primaryFillText(theme, { color: "customPrimary.3" }),
    ).toBeUndefined();
    expect(
      primaryFillText(theme, { color: "customPrimary", autoContrast: true }),
    ).toBeUndefined();
    expect(
      primaryFillText({ ...theme, autoContrast: true }, {}),
    ).toBeUndefined();
  });
});
