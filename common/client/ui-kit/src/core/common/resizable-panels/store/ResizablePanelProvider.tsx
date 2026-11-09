import { createContext, useContext, useRef, type ReactNode } from 'react';
import { createStore, useStore } from 'zustand';

interface PanelRef {
  collapse: () => void;
  expand: () => void;
  getId: () => string;
  getSize: () => number;
  isCollapsed: () => boolean;
  isExpanded: () => boolean;
  resize: (size: number) => void;
}

interface PanelGroupRef {
  getId: () => string;
  getLayout: () => number[];
  setLayout: (layout: number[]) => void;
}

interface ResizablePanelStoreState {
  panels: Record<string, PanelRef>;
  groups: Record<string, PanelGroupRef>;
  panelCollapsedStates: Record<string, boolean>;

  registerPanel: (id: string, ref: PanelRef) => void;
  unregisterPanel: (id: string) => void;

  registerGroup: (id: string, ref: PanelGroupRef) => void;
  unregisterGroup: (id: string) => void;

  collapsePanel: (id: string) => void;
  expandPanel: (id: string) => void;
  togglePanel: (id: string) => void;
  setPanelCollapsed: (id: string, collapsed: boolean) => void;
  resizePanel: (id: string, size: number) => void;

  setGroupLayout: (groupId: string, layout: number[]) => void;
}
type ResizablePanelStore = ReturnType<typeof createResizablePanelStore>;

const createResizablePanelStore = () => {
  return createStore<ResizablePanelStoreState>()((set, get) => ({
    panels: {},
    groups: {},
    panelCollapsedStates: {},

    registerPanel: (id, ref) =>
      set((state) => ({
        panels: { ...state.panels, [id]: ref },
        panelCollapsedStates: {
          ...state.panelCollapsedStates,
          [id]: ref.isCollapsed(),
        },
      })),

    unregisterPanel: (id) =>
      set((state) => {
        const { [id]: _, ...rest } = state.panels;
        const { [id]: __, ...restCollapsedStates } = state.panelCollapsedStates;
        return { panels: rest, panelCollapsedStates: restCollapsedStates };
      }),

    registerGroup: (id, ref) =>
      set((state) => ({ groups: { ...state.groups, [id]: ref } })),

    unregisterGroup: (id) =>
      set((state) => {
        const { [id]: _, ...rest } = state.groups;
        return { groups: rest };
      }),

    collapsePanel: (id) => {
      const panel = get().panels[id];
      if (panel && panel.isExpanded()) {
        panel.collapse();
        set((state) => ({
          panelCollapsedStates: { ...state.panelCollapsedStates, [id]: true },
        }));
      }
    },

    expandPanel: (id) => {
      const panel = get().panels[id];
      if (panel && panel.isCollapsed()) {
        panel.expand();
        set((state) => ({
          panelCollapsedStates: { ...state.panelCollapsedStates, [id]: false },
        }));
      }
    },

    togglePanel: (id) => {
      const panel = get().panels[id];
      if (panel) {
        if (panel.isCollapsed()) {
          panel.expand();
          set((state) => ({
            panelCollapsedStates: {
              ...state.panelCollapsedStates,
              [id]: false,
            },
          }));
        } else {
          panel.collapse();
          set((state) => ({
            panelCollapsedStates: { ...state.panelCollapsedStates, [id]: true },
          }));
        }
      }
    },

    setPanelCollapsed: (id, collapsed) => {
      set((state) => ({
        panelCollapsedStates: {
          ...state.panelCollapsedStates,
          [id]: collapsed,
        },
      }));
    },

    resizePanel: (id, size) => {
      const panel = get().panels[id];
      if (panel) {
        panel.resize(size);
      }
    },

    setGroupLayout: (groupId, layout) => {
      const group = get().groups[groupId];
      if (group && typeof group.setLayout === 'function') {
        group.setLayout(layout);
      }
    },
  }));
};

const ResizablePanelStoreContext = createContext<ResizablePanelStore | null>(
  null
);

interface ResizablePanelProviderProps {
  children: ReactNode;
}
export function ResizablePanelProvider({
  children,
}: ResizablePanelProviderProps) {
  const storeRef = useRef<ResizablePanelStore>(undefined);
  if (!storeRef.current) {
    storeRef.current = createResizablePanelStore();
  }

  return (
    <ResizablePanelStoreContext.Provider value={storeRef.current}>
      {children}
    </ResizablePanelStoreContext.Provider>
  );
}

export function useResizablePanelContext<T>(
  selector: (state: ResizablePanelStoreState) => T
): T {
  const store = useContext(ResizablePanelStoreContext);
  if (!store) {
    throw new Error('useResizablePanelContext must be used within a provider');
  }
  return useStore(store, selector);
}
