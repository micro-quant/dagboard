// @vitest-environment jsdom
// The pause of a dagboard's automatic refreshes: shown in view mode while the dagboard or one of
// its bricks refreshes by itself, also when the dagboard hides Refresh, so that its charts can
// always be stopped from changing; it pauses and resumes, and says which it does.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { FN_SETTING_REFRESH_NAME } from '@microquant/model/core/utils/constants';
import type { FunctionNode, NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import { PauseAutoRefreshButton } from './PauseAutoRefreshButton.tsx';
import { useIsInputPanelShown } from './useIsInputPanelShown.ts';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

interface FakeState {
  dashboard: { settings: { automaticRefreshTimeout: number; hideRefreshButton: boolean }; inputWidgetIds: number[] };
  nodesById: Record<number, NodeType>;
  isRootDagboard: boolean;
  autoRefreshPaused: boolean;
  live?: { state: 'live' | 'paused' | 'stopped' } | null;
  setAutoRefreshPaused: (paused: boolean) => void;
}
const dagboard = vi.hoisted(() => ({ state: undefined as unknown as FakeState }));
vi.mock('../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) => selector(dagboard.state),
}));

// The router's, which layout mode reads; this dagboard has no toolbar
vi.mock('../toolbar/useIsToolbarShown.ts', () => ({ useIsToolbarShown: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const brick = (refreshSeconds: number): FunctionNode => ({
  type: 'function',
  functionId: '_private/fit',
  inputs: [],
  outputs: [],
  settings: [{ name: FN_SETTING_REFRESH_NAME, type: 'int', container: 'scalar', value: refreshSeconds }],
});

let root: Root;
let host: HTMLElement;
let panelShown: boolean;

function Panel() {
  panelShown = useIsInputPanelShown();
  return <PauseAutoRefreshButton />;
}

function render() {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <Panel />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

const button = () => host.querySelector<HTMLButtonElement>('button');

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  dagboard.state = {
    dashboard: { settings: { automaticRefreshTimeout: 0, hideRefreshButton: true }, inputWidgetIds: [] },
    nodesById: {},
    isRootDagboard: true,
    autoRefreshPaused: false,
    setAutoRefreshPaused: vi.fn((paused: boolean) => {
      dagboard.state = { ...dagboard.state, autoRefreshPaused: paused };
    }),
  };
  useLayoutStore.setState({ dashboardEditMode: undefined });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('PauseAutoRefreshButton', () => {
  it('is not there for a dagboard that never refreshes by itself', () => {
    dagboard.state.nodesById = { 3: brick(0) };
    render();
    expect(button()).toBeNull();
    expect(panelShown).toBe(false);
  });

  it("shows for the dagboard's own interval, in an input panel that shows for it even with Refresh hidden", () => {
    dagboard.state.dashboard.settings.automaticRefreshTimeout = 5;
    render();
    expect(button()?.getAttribute('aria-label')).toBe('Pause automatic refresh');
    expect(panelShown).toBe(true);
  });

  it("shows for a brick's interval, and pauses and resumes the refreshes, saying which it does", () => {
    dagboard.state.nodesById = { 3: brick(10) };
    render();
    act(() => button()!.click());
    expect(dagboard.state.setAutoRefreshPaused).toHaveBeenLastCalledWith(true);
    render();
    expect(button()?.getAttribute('aria-label')).toBe('Resume automatic refresh');
    act(() => button()!.click());
    expect(dagboard.state.setAutoRefreshPaused).toHaveBeenLastCalledWith(false);
  });

  it('shows for a live dagboard, whose updates it pauses too', () => {
    dagboard.state.nodesById = { 3: brick(0) };
    dagboard.state = { ...dagboard.state, live: { state: 'live' } };
    render();
    expect(button()?.getAttribute('aria-label')).toBe('Pause automatic refresh');
  });

  it('is not there in edit mode, where nothing refreshes by itself', () => {
    dagboard.state.dashboard.settings.automaticRefreshTimeout = 5;
    useLayoutStore.setState({ dashboardEditMode: 'layout' });
    render();
    expect(button()).toBeNull();
  });
});
