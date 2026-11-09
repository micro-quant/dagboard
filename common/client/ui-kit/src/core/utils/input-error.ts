// The error of an input made of other inputs, such as a map's group or a table, which shows its
// error text in a Mantine Input.Wrapper around them. The inputs inside have wrappers of their own,
// so the outer text describes none of them: the group, or the table, points at it instead.
import type { ReactNode } from 'react';

/** Whether an input's `error` shows a text, as Mantine shows one for any error but a boolean. */
const errorShown = (error: ReactNode): boolean => !!error && typeof error !== 'boolean';

/**
 * The id of the error text of the Input.Wrapper with id `wrapperId`, as Mantine gives it, while
 * `error` shows one, for the aria-describedby of what the wrapper holds, or undefined.
 */
export const wrapperErrorId = (wrapperId: string, error: ReactNode): string | undefined =>
  errorShown(error) ? `${wrapperId}-error` : undefined;
