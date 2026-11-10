import { t } from '@microquant/model/core/i18n/locale';
import { useEffect } from 'react';
import { modals } from '@mantine/modals';
import { openConfirmModal } from '@microquant/ui-kit/core/common/modals/useConfirmModal.tsx';
import {
  useNavigate,
  useRouter,
  type AnyRouter,
  type BlockerFn,
} from '@tanstack/react-router';

/**
 * The pages that warn before the user leaves them, while they have unsaved changes, each with the
 * search parameters that name another page at its path.
 */
const WARNINGS = new Map<object, readonly string[]>();
/** The one prompt that asks before leaving them. */
const LEAVING_MODAL_ID = 'leaving-unsaved-changes';

// The prompt opens here, on the push or the navigation, rather than from each warning page's
// state: however many pages warn, navigations come, or a page remounts while it's open, there's
// one, and its Cancel leaves none. Mantine's modals stack, so the one open goes first, and
// its navigation stays where it is.
function askToLeave(leave: () => void, stay: () => void = () => {}) {
  modals.close(LEAVING_MODAL_ID);
  openConfirmModal({
    title: t('Unsaved changes'),
    modalId: LEAVING_MODAL_ID,
    onConfirm: leave,
    // Cancelled, dismissed or replaced; after Discard, the navigation has gone already
    onClose: stay,
    alert: {
      title: t("This can't be undone"),
      text: t('Leave and discard the unsaved changes?'),
      color: 'red',
      icon: 'tabler:exclamation-circle',
    },
    confirmBtn: {
      label: t('Discard changes'),
      color: 'red',
      icon: 'tabler:arrow-back-up',
    },
  });
}

// Set once the user agreed to leave the app's document for another, so that the warning pages'
// beforeunload doesn't ask a second time. A page that starts warning after that asks again.
let leavingAgreed = false;

function acceptActionWhenReady(acceptAction: () => void, force: boolean) {
  if (force || WARNINGS.size == 0) {
    acceptAction();
    return;
  }
  askToLeave(acceptAction);
}

/**
 * Runs `leave` once the user agrees to leave the page: at once where no page warns, else once
 * they discard the changes, and never on Cancel. For a navigation that hands the next page
 * something first, such as a new brick's draft, which must not reach it, or wait for the next
 * one, when the user stays. `leave` navigates with `ignoreBlocker`, since the user has answered.
 */
export function leaveThen(leave: () => void) {
  acceptActionWhenReady(leave, false);
}

/**
 * Runs `leave`, which leaves the app for another document, such as a sign-out, once the user agrees
 * to leave the page, as `leaveThen` does. Once they've discarded the changes, the browser's own
 * "Leave site?" doesn't ask again as the document unloads. The app's prompt asks first, rather than
 * the browser's alone, because `leave` may do its work before the document unloads, such as signing
 * out, which Cancel in the browser's prompt couldn't undo.
 */
export function leaveAppThen(leave: () => void) {
  acceptActionWhenReady(() => {
    leavingAgreed = true;
    leave();
  }, false);
}

/** Whether a page has unsaved changes, which it warns about before the user leaves it. */
export function hasUnsavedChanges(): boolean {
  return WARNINGS.size > 0;
}

/**
 * Runs `leave`, which leaves the app for another document, once the user has chosen to discard
 * the unsaved changes in a prompt of the app's own, other than the one `leaveAppThen` asks, so that
 * the browser's own "Leave site?" doesn't ask again as the document unloads.
 */
export function leaveAppDiscarding(leave: () => void) {
  leavingAgreed = true;
  leave();
}

// Every other way off the page asks too: a router link, such as the sidebar's, the browser's Back
// and Forward, or a navigation in code. Only a change of page asks: a change of the page's
// search, such as its tab or layout, or a history entry of its own, such as the graph's, is the
// page's own, unless the page names that search as another page, as a new brick's kind is.
// Resolves to true to keep the page.
//
// A second Back or Forward while the prompt asks takes the first one's place, and the first is
// left unanswered. The browser has moved on already, and the router steps it back by as far as
// each Back went: answering the first, as its prompt closes, would step it back from where the
// second left it, and so to the wrong page. The second's answer takes the browser back to the page,
// or on to where the two went; one that comes back to the page itself, such as Forward after Back,
// closes the prompt, as the browser is where the page is.
let asking: { replaced: boolean } | undefined;

function replaceAsking() {
  if (asking !== undefined) {
    asking.replaced = true;
    asking = undefined;
  }
}

const blockLeaving: BlockerFn = ({ currentLocation, nextLocation, action }) => {
  const leaving =
    WARNINGS.size > 0 &&
    (currentLocation.pathname !== nextLocation.pathname ||
      [...WARNINGS.values()].some((pageSearch) =>
        pageSearch.some(
          (key) =>
            new URLSearchParams(currentLocation.search).get(key) !==
            new URLSearchParams(nextLocation.search).get(key)
        )
      ));
  if (!leaving) {
    if (asking !== undefined && action !== 'PUSH' && action !== 'REPLACE') {
      replaceAsking();
      modals.close(LEAVING_MODAL_ID);
    }
    return false;
  }
  return new Promise<boolean>((resolve) => {
    replaceAsking();
    const prompt = { replaced: false };
    asking = prompt;
    const answer = (keep: boolean) => {
      if (prompt.replaced) {
        return;
      }
      asking = undefined;
      resolve(keep);
    };
    askToLeave(
      () => answer(false),
      () => answer(true)
    );
  });
};

// The router's blocker, one however many pages warn, so a navigation asks once
const unblocks = new Map<AnyRouter, { count: number; unblock: () => void }>();

function blockRouter(router: AnyRouter): () => void {
  const blocked = unblocks.get(router) ?? {
    count: 0,
    // The warning pages add their own beforeunload, as a reload or a closed tab never routes
    unblock: router.history.block({
      blockerFn: blockLeaving,
      enableBeforeUnload: false,
    }),
  };
  blocked.count++;
  unblocks.set(router, blocked);
  return () => {
    if (--blocked.count == 0) {
      blocked.unblock();
      unblocks.delete(router);
    }
  };
}

/**
 * Closes the page's dialogs, such as a brick's editor or the dagboard's Settings, once a
 * navigation leaves its path, so that none stays open over the next page, where it would act on a
 * page that's gone. A dialog with changes asks before the navigation, as the page does.
 */
export function useClosingDialogsOnLeaving() {
  const router = useRouter();
  useEffect(
    () =>
      router.subscribe('onBeforeNavigate', ({ pathChanged }) => {
        if (pathChanged) {
          modals.closeAll();
        }
      }),
    [router]
  );
}

const NO_PAGE_SEARCH: readonly string[] = [];

interface PushOptions {
  /** Whether the page takes the place of the one open in the history, as a new page's first save does. */
  replace?: boolean;
}

interface AppRouterResponse {
  push: (route: string, options?: PushOptions) => void;
}

/**
 * @param shouldWarn if true, leaving the page asks the user first: a push, a router link, the
 * browser's Back and Forward, and closing the window.
 * @param pageSearch the search parameters whose change, at the same path, is another page, which
 * asks too, such as a new brick's kind. Give a constant, so the warning isn't made again.
 * @returns a push function (like next's useRouter().push), which asks before any navigation where
 * a page warns, unless its route has the `f` search parameter.
 */
export default function useAppRouter(
  shouldWarn?: boolean,
  pageSearch: readonly string[] = NO_PAGE_SEARCH
): AppRouterResponse {
  const nav = useNavigate();
  const router = useRouter();

  useEffect(() => {
    if (shouldWarn) {
      const warning = {};
      WARNINGS.set(warning, pageSearch);
      const unblock = blockRouter(router);
      leavingAgreed = false;
      const handleWindowClose = (e: BeforeUnloadEvent) => {
        if (leavingAgreed) {
          return;
        }
        e.preventDefault();
        const event = e || window.event;
        return (event.returnValue = 'Are you sure you want to leave?');
      };
      window.addEventListener('beforeunload', handleWindowClose);
      return () => {
        WARNINGS.delete(warning);
        unblock();
        window.removeEventListener('beforeunload', handleWindowClose);
      };
    }
  }, [shouldWarn, router, pageSearch]);

  return {
    push: (route: string, { replace }: PushOptions = {}) => {
      const { to, force } = forcedRoute(route);
      acceptActionWhenReady(
        () => {
          // It asked already, or was forced
          nav({ to, ignoreBlocker: true, replace });
        },
        force
      );
    },
  };
}

/**
 * The route a push goes to, without its `f` search parameter, and whether it had one: `f` only
 * tells the push not to ask, so it never reaches the address. The router would keep it in the
 * page's path, where the page's next change of its search, such as its layout, would add
 * `?layout=xl` after it, and the address would read `?f?layout=xl`, one parameter `f?layout`.
 */
export function forcedRoute(route: string): { to: string; force: boolean } {
  const at = route.indexOf('?');
  if (at < 0) {
    return { to: route, force: false };
  }
  const parameters = route.slice(at + 1).split('&');
  const kept = parameters.filter((parameter) => parameter !== 'f');
  return {
    to: kept.length > 0 ? `${route.slice(0, at)}?${kept.join('&')}` : route.slice(0, at),
    force: kept.length < parameters.length,
  };
}
