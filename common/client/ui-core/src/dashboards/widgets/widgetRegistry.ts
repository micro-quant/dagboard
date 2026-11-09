import {
  createContext,
  lazy,
  useContext,
  type LazyExoticComponent,
} from 'react';
import {
  createWidgetRegistry,
  type WidgetEntry,
  type WidgetRegistry,
} from '@microquant/model/dashboards/widgets/WidgetRegistry';
import {
  defaultWidgets as defaultWidgetModules,
  type WidgetComponentType,
  type WidgetModule,
} from '@microquant/widgets';

/** Where an installed widget comes from: its package's name and version. */
export interface WidgetSource {
  name: string;
  version: string;
  /** Whether it's the workspace's own widget, which the assistant made. */
  own?: boolean;
}

/** A widget the app can draw: its config, and its component, which loads when it's first drawn. */
export interface AppWidget extends WidgetEntry {
  Component: LazyExoticComponent<WidgetComponentType>;
  /** The package of an installed widget, drawn in a sandboxed frame. A built-in widget has none. */
  source?: WidgetSource;
}

export type AppWidgetRegistry = WidgetRegistry<AppWidget>;

/** The widget the app draws for a widget module, whose component loads from its own chunk. */
function appWidget({ config, load }: WidgetModule): AppWidget {
  return { config, Component: lazy(load) };
}

/** The widgets compiled into the apps, from @microquant/widgets. */
export const defaultWidgets: readonly AppWidget[] =
  defaultWidgetModules.map(appWidget);

export const defaultWidgetRegistry: AppWidgetRegistry =
  createWidgetRegistry(defaultWidgets);

/**
 * A registry whose widgets change without it changing: `set` gives it the widgets
 * installed now. A dagboard's store is made from the registry, so one open in edit mode keeps its
 * state when a package is installed or removed, and the parts that list or draw widgets follow
 * `version`, which `set` moves on.
 */
interface LiveWidgetRegistry {
  registry: AppWidgetRegistry;
  /** Gives the registry these widgets, unless they're the ones it has, and says whether they changed. */
  set(widgets: readonly AppWidget[]): boolean;
  /** How many times its widgets changed. */
  readonly version: number;
}

/** A live registry, with `widgets` to begin with. It throws, as a registry does, on two widgets of a kind with one type. */
export function createLiveWidgetRegistry(
  widgets: readonly AppWidget[]
): LiveWidgetRegistry {
  let current = { widgets, registry: createWidgetRegistry(widgets) };
  let version = 0;
  return {
    registry: {
      get: (kind, subType) => current.registry.get(kind, subType),
      list: (kind) => current.registry.list(kind),
    },
    set(next) {
      if (
        next.length === current.widgets.length &&
        next.every((widget, i) => widget === current.widgets[i])
      ) {
        return false;
      }
      current = { widgets: next, registry: createWidgetRegistry(next) };
      version += 1;
      return true;
    },
    get version() {
      return version;
    },
  };
}

const WidgetRegistryContext = createContext<AppWidgetRegistry>(
  defaultWidgetRegistry
);

// A live registry's version, so the parts that use it draw again when its widgets change
const WidgetRegistryVersionContext = createContext(0);

/** Gives its children a registry other than the default widgets, such as one with a marketplace's widgets. */
export const WidgetRegistryProvider = WidgetRegistryContext.Provider;

/** Gives its children a live registry's version, under the WidgetRegistryProvider of its registry. */
export const WidgetRegistryVersionProvider =
  WidgetRegistryVersionContext.Provider;

/** The widgets the dagboards and the function pages can use. */
export function useWidgetRegistry(): AppWidgetRegistry {
  useContext(WidgetRegistryVersionContext);
  return useContext(WidgetRegistryContext);
}
