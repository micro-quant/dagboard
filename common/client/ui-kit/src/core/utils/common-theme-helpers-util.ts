import type { MantineSize, MantineTheme } from '@mantine/core';
import { createStyles } from '@mantine/emotion';

// ** mantine default breakpoints ** //
// https://v6.mantine.dev/styles/responsive/
export const mantineBreakpoints = {
  xs: '36em',
  sm: '48em',
  md: '62em',
  lg: '75em',
  xl: '88em',
};

/*
  Mantine default zIndexes:

  Modal Overlay - 201
  Modal - 202

*/

export const useCommonStyles = createStyles((theme, _, u) => ({
  responsiveTitle: {
    fontSize: '1.8rem',
    [u.smallerThan('lg')]: {
      fontSize: '1.5rem',
    },
    [u.smallerThan('md')]: {
      fontSize: '1.2rem',
    },
    [u.smallerThan('sm')]: {
      fontSize: '1rem',
    },
    [u.smallerThan('xs')]: {
      fontSize: '0.8rem',
    },
  },
  responseiveTab: {
    fontSize: '1.1rem',
    padding: '0.75rem 1.5rem ',
    [u.smallerThan('lg')]: {
      fontSize: '1rem',
    },
    [u.smallerThan('md')]: {
      fontSize: '0.9rem',
      padding: '0.65rem 0.6rem ',
    },
    [u.smallerThan('sm')]: {
      fontSize: '0.8rem',
      padding: '0.5rem 0.4rem ',
    },
    [u.smallerThan('xs')]: {
      fontSize: '0.7rem',
      padding: '0.4rem 0.3rem ',
    },
    [u.smallerThan(380)]: {
      '& .mantine-Text-root': { transform: 'translateX(-4px)' },
      '& svg': {
        display: 'none',
      },
    },
  },
}));

type ParsedValues = ({
  r: number;
  g: number;
  b: number;
  a: number;
  original: string | undefined;
  rest: string | undefined;
} | null)[];

/**
 * Extracts RGBA values from a CSS shadow string.
 *
 * This function parses a CSS shadow string and extracts RGBA color values along with any additional
 * string content. It returns an array of objects, each representing the parsed RGBA values and the
 * original and remaining parts of the shadow string.
 *
 * @param {string} shadowValue - The CSS shadow string to parse.
 * @returns {ParsedValues} An array of objects, each containing parsed RGBA values and additional string content.
 */
export const extractShadowValues = (shadowValue: string) => {
  const shadowParts = shadowValue.split(/,\s*(?![^()]*\))/);

  const extractedRGBAValues = shadowParts
    .map((part) => {
      const rgbaMatch = part.match(
        /(.*rgba\((\d+), (\d+), (\d+), ([\d.]+)\))(.*)/
      );
      if (rgbaMatch) {
        const [, original, r, g, b, a, rest] = rgbaMatch;

        return {
          r: parseInt(r!),
          g: parseInt(g!),
          b: parseInt(b!),
          a: parseFloat(a!),
          original,
          rest: rest?.trim(),
        };
      }
      return null;
    })
    .filter(Boolean);

  return extractedRGBAValues;
};

/**
 * Assembles a CSS shadow string from parsed RGBA values, applying a scale to the alpha channel.
 *
 * This function takes an array of parsed RGBA values and a scale value, then assembles a new CSS shadow
 * string. The alpha channel of each color is scaled by the provided scale value. The function handles
 * edge cases to ensure the resulting alpha value is between 0 and 1.
 *
 * @param {ParsedValues} parsedValues - An array of parsed RGBA values.
 * @param {number} scaleValue - The scale factor to apply to the alpha channel of each color.
 * @returns {string | undefined} The assembled CSS shadow string, or undefined if input is invalid.
 */
export const assembleShadowString = (
  parsedValues: ParsedValues,
  scaleValue: number
) => {
  if (!parsedValues) return undefined;
  const assembledString = parsedValues
    .map((value) => {
      if (!value) return '';
      const { r, g, b, a, original, rest } = value;
      const scaledAlpha = Math.max(Math.min(a * scaleValue, 1), 0).toFixed(3);
      const trimmedAlpha = scaledAlpha
        .toString()
        .replace(/\.0+$|(\.\d*?[1-9])0+$/, '$1');
      const scaledColor = `rgba(${r}, ${g}, ${b}, ${trimmedAlpha})`;

      return (
        original?.replace(/rgba\([\d\s,.-]+\)/, scaledColor) +
        (rest ? ' ' + rest : '')
      );
    })
    .join(', ');

  return assembledString;
};

/**
 * Scales the alpha channel of RGBA colors in a CSS box-shadow string.
 *
 * This function scales the alpha channel of all RGBA colors found in a CSS shadow string by a given scale value.
 * It first extracts the RGBA values from the shadow string, then scales the alpha channel, and finally assembles
 * the modified shadow string.
 *
 * @param {number} scaleValue - The scale factor to apply to the alpha channel of each color.
 * @param {string} shadowString - The CSS shadow string to modify.
 * @returns {string | undefined} The modified CSS shadow string with scaled alpha values, or undefined if input is invalid.
 */
export function scaleShadow(
  scaleValue: number,
  shadowString: string
): string | undefined {
  const parsedValues = extractShadowValues(shadowString);

  return assembleShadowString(parsedValues, scaleValue);
}

const MIN_CAPS: Record<MantineSize, number> = {
  xs: 2,
  sm: 4,
  md: 6,
  lg: 8,
  xl: 10,
};

const MAX_CAPS: Record<MantineSize, number> = {
  xs: 8,
  sm: 12,
  md: 16,
  lg: 24,
  xl: 30,
};

export function getCappedCssSize(
  size: MantineSize,
  theme: MantineTheme,
  clamped = false,
  capOffset = 0
): string | MantineSize {
  if (!clamped || !size) {
    return size;
  }
  const minCap = MIN_CAPS[size]! + capOffset;
  const maxCap = MAX_CAPS[size]! + capOffset;
  const pxVal = theme.spacing[size]!;
  return `clamp(${minCap}px, ${pxVal}, ${maxCap}px)`;
}

/**
 * A size in rem, such as `1rem` or Mantine's `calc(1rem * var(--mantine-scale))`, in pixels at the
 * page's root font size, which the browser's text size sets: 16 px by default, 32 px at 200%. A
 * component that takes its font size in pixels, such as the code editor, then grows with the
 * browser's text size as the rest of the page does. A size in px stays as it is.
 */
export function remStringToPxNumber(remString: string) {
  const rem = /(\d*\.?\d+)\s*rem/.exec(remString);
  return rem ? Number(rem[1]) * rootFontSize() : parseFloat(remString);
}

/** The page's root font size in pixels, or the browsers' default, 16, where there's no page. */
function rootFontSize(): number {
  if (typeof document === 'undefined') return 16;
  const size = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return size > 0 ? size : 16;
}
