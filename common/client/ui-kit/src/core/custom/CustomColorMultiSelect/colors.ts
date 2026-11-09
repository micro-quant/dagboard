/** The colour the picker opens on when a new colour is added. */
export const DEFAULT_PICKER_COLOR = `rgba(62, 129, 133, 1)`;

export function generateRandomRGBA(): string {
  const red = Math.floor(Math.random() * 256);
  const green = Math.floor(Math.random() * 256);
  const blue = Math.floor(Math.random() * 256);

  return `rgba(${red}, ${green}, ${blue}, 1)`;
}

// matches hex, rgb, and rgba colors
const VALID_COLOR_REGEX =
  '#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})|rgb\\(\\s*(1?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\\s*,\\s*(1?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\\s*,\\s*(1?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\\s*\\)|rgba\\(\\s*(1?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\\s*,\\s*(1?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\\s*,\\s*(1?[0-9]{1,2}|2[0-4][0-9]|25[0-5])\\s*,\\s*(0|0?\\.\\d+|1(\\.0)?)\\s*\\)';

export const isValidColor = (color: string): boolean => {
  return new RegExp(VALID_COLOR_REGEX).test(color);
};
