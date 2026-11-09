// The search params the app's pages read, and the dagboard's layout a dagboard's page opens with.
import { getSize, SCREEN_SIZES, type Size } from '@microquant/ui-core/dashboards/gridstack/gridsize-util.ts';

/**
 * A route's validateSearch: the search params `reads` names, each read as the page takes it, and
 * no others, as a zod object of optional fields read them. A value the page can't take is left out,
 * as undefined, so that the router drops it from the address too, rather than making the link the
 * error page, which a reload can't leave. Plain checks rather than zod's, which would put all
 * of zod in the first visit's JavaScript.
 */
export function searchParams<S extends Record<string, unknown>>(reads: { [K in keyof S]: (value: unknown) => S[K] | undefined }) {
  return (search: Record<string, unknown>): Partial<S> => {
    const valid: Partial<S> = {};
    for (const name of Object.keys(reads) as (keyof S & string)[]) {
      if (search[name] !== undefined) {
        valid[name] = reads[name](search[name]);
      }
    }
    return valid;
  };
}

export const oneOf = <T extends string>(values: readonly T[]) => (value: unknown): T | undefined =>
  (values as readonly unknown[]).includes(value) ? (value as T) : undefined;
export const aString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
// The router reads a search value as JSON first, so a hand-written ?subdag=2 is the number 2
export const aName = (value: unknown): string | undefined => (typeof value === 'number' && Number.isFinite(value) ? String(value) : aString(value));
export const aLayout = oneOf(Object.keys(SCREEN_SIZES) as Size[]);

// A dagboard's, and its preview's: the subdagboard it shows
export const subdagSearch = searchParams<{ subdag: string }>({ subdag: aName });

// A dagboard's layout: the one the user chose last, else the screen's
export function savedLayout<T extends { layout?: Size }>({ search, next }: { search: T; next: (search: T) => T }): T {
  let saved: Size | undefined;
  try {
    saved = JSON.parse(localStorage.getItem('selectedDashboardLayout') ?? 'null')?.savedLayout;
  } catch {
    // A layout the app can't read is no layout
  }
  const layout = saved || getSize(window.innerWidth);
  const given = next(search);
  // A layout the page can't take, such as ?layout=XL, is the one it would choose
  return given.layout === undefined || aLayout(given.layout) !== undefined ? { layout, ...given } : { ...given, layout };
}
