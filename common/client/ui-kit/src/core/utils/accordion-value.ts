// Mantine's Accordion builds an item's control and panel ids from its value, and links them with
// `aria-labelledby` and `aria-controls`. Those attributes are lists of ids split on whitespace, so
// an item whose value is a name with a space, such as a section's "Margins (inches)", would leave
// its panel an unnamed region and its control pointing at nothing. These map a name to a value
// with no whitespace, and back.

/** The value an accordion item takes for `name`: its URI encoding, which has no whitespace. */
export const accordionValue = (name: string): string => encodeURIComponent(name);

/** The name an accordion item's value was made from by `accordionValue`. */
export const accordionName = (value: string): string => decodeURIComponent(value);
