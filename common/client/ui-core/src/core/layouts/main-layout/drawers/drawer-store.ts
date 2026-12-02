import { useMediaQuery } from '@mantine/hooks';
import { create, type StoreApi, type UseBoundStore } from 'zustand';

import { refocusIfLost } from '../../../utils/menu-focus.ts';

/**
 * The shell's two drawers, which work the same way: the left one, the menu, which is the
 * single-user app's sidebar or studio's main menu with the page's own navbar, and the right one, the
 * assistant's.
 */
export type DrawerSide = 'left' | 'right';

/**
 * On a wide screen a drawer is open, its rail of icons where it has one, or closed where it has none:
 * one with a rail is never closed.
 */
type DrawerState = 'open' | 'rail' | 'closed';

/** The right drawer's width as it first opens, and after a double-click on its handle, in pixels */
export const ASSISTANT_WIDTH = 360;

/** Each side's narrowest, in pixels; the widest is half the window */
export const MIN_DRAWER_WIDTH: Record<DrawerSide, number> = {
  left: 240,
  right: 320,
};

/**
 * A phone's screen, where each drawer is a sheet over the page; on a wider one they dock. It stops
 * just under 48em, where Mantine's AppShell, at its `sm` breakpoint, takes the window as a
 * desktop's: at 48em itself, as a tablet's 768 px upright, both would hold, and the drawer would
 * be drawn half docked and half a sheet.
 */
export const NARROW = '(max-width: 47.99em)';

/** Where the device keeps a drawer's state, for one of its memories, and its width. */
const drawerStateKey = (side: DrawerSide, memory = '') =>
  `drawer-${side}-state${memory ? `.${memory}` : ''}`;
const drawerWidthKey = (side: DrawerSide) => `drawer-${side}-width`;

/** The widest a drawer may be in this window, never under its narrowest. */
export function maxDrawerWidth(side: DrawerSide): number {
  return Math.max(MIN_DRAWER_WIDTH[side], Math.floor(window.innerWidth / 2));
}

function clampDrawerWidth(side: DrawerSide, width: number): number {
  return Math.round(
    Math.min(maxDrawerWidth(side), Math.max(MIN_DRAWER_WIDTH[side], width))
  );
}

// A frame whose storage is blocked keeps them for the page only
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string | undefined) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // kept for the page only
  }
}

function storedState(key: string): DrawerState | undefined {
  const state = stored(key);
  return state === 'open' || state === 'rail' || state === 'closed'
    ? state
    : undefined;
}

// A drawer with a rail collapses to it where another would close, and a state kept as closed, from
// before it had one, reads as its rail
const withRail = (state: DrawerState, hasRail: boolean): DrawerState =>
  hasRail && state === 'closed' ? 'rail' : state;

function storedWidth(side: DrawerSide): number | undefined {
  const width = Number(stored(drawerWidthKey(side)));
  return width ? Math.max(MIN_DRAWER_WIDTH[side], width) : undefined;
}

/** Whether the window is wide, where a drawer docks, rather than a phone's. */
export function isWide(): boolean {
  return !(window.matchMedia?.(NARROW).matches ?? false);
}

// What had the focus as each drawer opened, which gets it back as the drawer closes
const openers: Partial<Record<DrawerSide, HTMLElement>> = {};

const drawerElement = (side: DrawerSide) =>
  document.querySelector<HTMLElement>(`[data-drawer="${side}"]`);

// Into the drawer as it opens, unless it has the focus already, as the assistant's input does. The
// drawer takes the focus only until the focus leaves it, so that what returns the focus to it later,
// as a dialog opened over it does as it closes, doesn't take it from what in it has it now
function focusInto(side: DrawerSide) {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) {
    openers[side] = active;
  }
  requestAnimationFrame(() => {
    const drawer = drawerElement(side);
    if (drawer && !drawer.contains(document.activeElement)) {
      drawer.tabIndex = -1;
      drawer.addEventListener(
        'blur',
        () => drawer.removeAttribute('tabindex'),
        { once: true }
      );
      drawer.focus({ preventScroll: true });
    }
  });
}

// Each drawer's toggle: the menu button and the assistant's robot
const TOGGLES: Record<DrawerSide, string> = {
  left: '[data-tour="menu-toggle"]',
  right: '[data-tour="ai-assistant"]',
};

// Back to what opened it as it closes, if the focus was in it, or to its toggle, as the header's
// menu button, which shows again only once the drawer has closed
function focusBack(side: DrawerSide) {
  const opener = openers[side];
  delete openers[side];
  const active = document.activeElement;
  const inDrawer =
    !active ||
    active === document.body ||
    drawerElement(side)?.contains(active);
  if (!inDrawer) return;
  requestAnimationFrame(() => {
    const toggle = opener?.isConnected
      ? opener
      : document.querySelector<HTMLElement>(TOGGLES[side]);
    toggle?.focus({ preventScroll: true });
  });
}

// Whether the element, or one round it, is inert, as a drawer that's away is. Its property, which
// SideDrawer sets, and the attribute, which React writes, both count
function isInert(element: Element): boolean {
  for (let at: Element | null = element; at; at = at.parentElement) {
    if ((at as HTMLElement).inert === true || at.hasAttribute('inert')) {
      return true;
    }
  }
  return false;
}

// What opened the left sheet that a dialog put away as it opened, kept while that dialog, or one it
// hands over to, is open
let sheetBeforeDialog: { opener: HTMLElement | undefined } | undefined;

/**
 * Puts the phone's left sheet away as a dialog opens over the page, as Settings, which a row of the
 * sheet opens, does. That dialog gives the focus back, as it closes, to the row, which the sheet,
 * away and inert by then, keeps from it, so the focus would fall to the page: `focusAfterDialog`
 * gives it to what opened the sheet instead.
 */
export function putSheetAwayForDialog(): void {
  if (!useLeftDrawer.getState().sheet) return;
  sheetBeforeDialog = { opener: openers.left };
  delete openers.left;
  useLeftDrawer.setState({ sheet: false });
}

/**
 * Once the dialog that put the left sheet away has closed, with the ones it handed over to, gives
 * the focus to what opened the sheet, else to its toggle, the header's menu button, if within the
 * next second it falls to the page or stays in the sheet. It gives the function that stops the
 * check, as `refocusIfLost` does.
 */
export function focusAfterDialog(): () => void {
  const before = sheetBeforeDialog;
  sheetBeforeDialog = undefined;
  if (!before) return () => {};
  return refocusIfLost(
    () =>
      [
        before.opener,
        document.querySelector<HTMLElement>(TOGGLES.left),
      ].filter((it) => it?.isConnected && !isInert(it)),
    (focused) =>
      focused === null || focused === document.body || isInert(focused)
  );
}

interface DrawerStore {
  /** On a wide screen: open, its rail or closed, as the device keeps it */
  state: DrawerState;
  /**
   * Whether it has a rail of icons, as the single-user app's sidebar, which the shell says from
   * the page's navbar: then it has no close button, as its own collapse button takes the button's
   * place, and it's never closed on a wide screen, where it's open or its rail
   */
  hasRail: boolean;
  /** On a phone: whether its sheet is over the page, which the device doesn't keep */
  sheet: boolean;
  /**
   * Hidden for now, as by the dagboard's full view, which keeps what the user chose: it shows as it
   * was once that ends, or once the user opens it
   */
  hidden: boolean;
  /**
   * Whether the page offers it: the single-user app's pages without the assistant's robot in their
   * top bar, such as the home, keep the assistant's drawer away, as the user couldn't open it
   * there, and it shows as it was again beside the next page that offers it. Opening it, as Make
   * does when it asks the assistant, offers it on the page until the next one
   */
  offered: boolean;
  /** Its width open on a wide screen, as the device keeps it; the page's default until it's set */
  width?: number;
  /**
   * Which of the device's memories its state is: the single-user app keeps the left drawer's for a
   * dagboard's and a brick's pages apart from the others'
   */
  memory: string;
  /** Opens it, docked on a wide screen and as a sheet on a phone, and moves the focus into it */
  open: () => void;
  /**
   * Closes it, or collapses it to its rail on a wide screen where it has one, and gives the focus
   * back to what opened it
   */
  close: () => void;
  toggle: () => void;
  /** Sets its state on a wide screen, as the left drawer's collapse and expand buttons do */
  setState: (state: DrawerState) => void;
  /** Says whether it has a rail, which it collapses to if it's closed */
  setHasRail: (hasRail: boolean) => void;
  /**
   * Clamps the width to its narrowest and half the window, and keeps it on the device; none puts it
   * back at the page's default
   */
  setWidth: (width?: number) => void;
  hide: () => void;
  show: () => void;
  /** Takes its state from the device's memory `memory`, or `fallback` while it has none */
  remember: (memory: string, fallback: DrawerState) => void;
}

/**
 * The width a drawer is drawn at on a wide screen: its rail's, for one with a rail, else its own or
 * `fallback`, which a narrower window than the one it was set in narrows.
 */
export function drawnWidth(
  side: DrawerSide,
  drawer: DrawerStore,
  fallback: number,
  railWidth?: number
): number {
  if (drawer.state === 'rail' && railWidth !== undefined) return railWidth;
  return clampDrawerWidth(side, drawer.width ?? fallback);
}

/** Whether a drawer shows on this screen, given its store's state. */
export function drawerShown(drawer: DrawerStore, wide: boolean): boolean {
  if (!drawer.offered) return false;
  return wide ? drawer.state !== 'closed' && !drawer.hidden : drawer.sheet;
}

// The device's memory of a drawer, as a page loads it
const loaded = (side: DrawerSide, fallback: DrawerState, hasRail = false) => ({
  state: withRail(storedState(drawerStateKey(side)) ?? fallback, hasRail),
  sheet: false,
  hidden: false,
  width: storedWidth(side),
  memory: '',
});

function createDrawerStore(side: DrawerSide, fallback: DrawerState) {
  return create<DrawerStore>((set, get) => {
    const setState = (state: DrawerState) => {
      const kept = withRail(state, get().hasRail);
      store(drawerStateKey(side, get().memory), kept);
      set({ state: kept, hidden: false });
    };
    return {
      ...loaded(side, fallback),
      hasRail: false,
      offered: true,
      open: () => {
        // Opened from the page, as Make asks the assistant from any page, it shows there too
        set({ offered: true });
        if (isWide()) {
          setState('open');
        } else {
          // One sheet at a time
          drawerStore(side === 'left' ? 'right' : 'left').setState({
            sheet: false,
          });
          set({ sheet: true });
        }
        focusInto(side);
      },
      close: () => {
        if (isWide()) setState('closed');
        else set({ sheet: false });
        focusBack(side);
      },
      toggle: () => {
        if (drawerShown(get(), isWide())) get().close();
        else get().open();
      },
      setState,
      setHasRail: (hasRail) =>
        set((drawer) => ({ hasRail, state: withRail(drawer.state, hasRail) })),
      setWidth: (width) => {
        const clamped =
          width === undefined ? undefined : clampDrawerWidth(side, width);
        store(
          drawerWidthKey(side),
          clamped === undefined ? undefined : String(clamped)
        );
        set({ width: clamped });
      },
      hide: () => set({ hidden: true, sheet: false }),
      show: () => set({ hidden: false }),
      remember: (memory, fallbackState) =>
        set((drawer) => ({
          memory,
          state: withRail(
            storedState(drawerStateKey(side, memory)) ?? fallbackState,
            drawer.hasRail
          ),
        })),
    };
  });
}

/** The left drawer, the menu: open until the user collapses it to its rail, or closes it */
export const useLeftDrawer = createDrawerStore('left', 'open');
/** The right drawer, the assistant's: closed until the user opens it */
export const useRightDrawer = createDrawerStore('right', 'closed');

/** Both drawers as a new page loads them, from the device's memory, as the tests open a new tab. */
export function loadDrawers() {
  useLeftDrawer.setState((drawer) => loaded('left', 'open', drawer.hasRail));
  useRightDrawer.setState((drawer) =>
    loaded('right', 'closed', drawer.hasRail)
  );
}

export const drawerStore = (
  side: DrawerSide
): UseBoundStore<StoreApi<DrawerStore>> =>
  side === 'left' ? useLeftDrawer : useRightDrawer;

/** Whether the window is wide, as the drawers dock there. */
export function useWide(): boolean {
  return !(
    useMediaQuery(NARROW, false, { getInitialValueInEffect: false }) ?? false
  );
}

/** Whether a drawer shows: docked on a wide screen, or as a sheet on a phone. */
export function useDrawerShown(side: DrawerSide): boolean {
  const wide = useWide();
  return drawerStore(side)((drawer) => drawerShown(drawer, wide));
}
