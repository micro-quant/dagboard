import { createContext, useContext } from 'react';

const WidgetTitleIdContext = createContext<string | undefined>(undefined);

/**
 * Gives the widgets below it the id of their title, which ui-core draws above each widget of a
 * dagboard: a table names itself by it, so that a screen reader says which widget's table it is.
 */
export const WidgetTitleIdProvider = WidgetTitleIdContext.Provider;

/** The id of the widget's title, or undefined when it's drawn with none, as outside a dagboard */
export function useWidgetTitleId(): string | undefined {
  return useContext(WidgetTitleIdContext);
}
