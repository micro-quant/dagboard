// What Make makes: the sidebar's Make opens a dialog, "Make a…", with five choices, a
// dagboard, a Logic Brick, a Link Brick, an Input Brick and a Viz Brick, and a prompt for the
// assistant. N, the rail's Make and the spotlight's "Make…" open it too. The choice made last is
// this browser's, as the rail is. A Link Brick is a Logic Brick that is an API or data client:
// Make starts it from ui-core's LINK_BRICK_TEMPLATE, and asks the assistant for one with a prompt
// that starts with LINK_BRICK_PROMPT, which gives it the Link Bricks instructions.
// Input and Viz Bricks take a prompt where the edition's assistant makes widgets,
// which it asks in its panel, as a dagboard's picker does; without a prompt, or elsewhere, they
// open the app's docs on widget packages and, where the edition shows it, Settings → Widgets.
import type { IconifyIcon } from '@iconify/react';
import { LINK_BRICK_PROMPT } from '@microquant/contracts/assistant';
import { t } from '@microquant/model/core/i18n/locale';
import type { CustomIconProps } from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { DAGBOARD_FUNCTION_ICON, DAGBOARD_INPUT_ICON, DAGBOARD_VIZ_ICON, LINK_BRICK_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import { create } from 'zustand';

/**
 * Make's: a plus with a sparkle above it, in the line style of Tabler's icons. An icon object,
 * which Iconify draws without looking it up.
 */
export const MAKE_ICON: IconifyIcon = {
  body: '<path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 8v12M4 14h12M21.6 6c-2.64 0-3.6.96-3.6 3.6c0-2.64-.96-3.6-3.6-3.6c2.64 0 3.6-.96 3.6-3.6c0 2.64.96 3.6 3.6 3.6"/>',
  width: 24,
  height: 24,
};

export type MakeKind = 'dagboard' | 'logic' | 'link' | 'input' | 'viz';

export interface MakeChoice {
  kind: MakeKind;
  /** Its title, in the user's language, as its hint and placeholder are. */
  readonly title: string;
  /** Its one line on its card. */
  readonly hint: string;
  icon: CustomIconProps['icon'];
  /** The prompt's placeholder, for a choice that the assistant makes from a prompt: an Input or Viz Brick's only where it makes widgets. */
  readonly placeholder?: string;
  /**
   * Whether Start blank makes one. A choice that can't start blank, an Input or a Viz Brick, is
   * made only from a prompt, where the assistant makes widgets, and otherwise opens the docs, which
   * its card says before it's picked.
   */
  blank: boolean;
}

/** The choices, in their row's order, the first the default. */
export const MAKE_CHOICES: readonly MakeChoice[] = [
  {
    kind: 'dagboard',
    blank: true,
    get title() {
      return t('Dagboard');
    },
    get hint() {
      return t('An app composed of bricks');
    },
    icon: 'tabler:layout-dashboard',
    get placeholder() {
      return t('A dagboard of…');
    },
  },
  {
    kind: 'logic',
    blank: true,
    get title() {
      return t('Logic Brick');
    },
    get hint() {
      return t('Python that turns inputs into results');
    },
    icon: DAGBOARD_FUNCTION_ICON,
    get placeholder() {
      return t('A brick that…');
    },
  },
  {
    kind: 'link',
    blank: true,
    get title() {
      return t('Link Brick');
    },
    get hint() {
      return t('Connect to an API, a file or a database');
    },
    icon: LINK_BRICK_ICON,
    get placeholder() {
      return t('Connect to…');
    },
  },
  {
    kind: 'input',
    blank: false,
    get title() {
      return t('Input Brick');
    },
    get hint() {
      return t('A control that gives a dagboard values');
    },
    icon: DAGBOARD_INPUT_ICON,
    get placeholder() {
      return t('A slider from 0 to 100, in steps of 5');
    },
  },
  {
    kind: 'viz',
    blank: false,
    get title() {
      return t('Viz Brick');
    },
    get hint() {
      return t('A chart or a table of results');
    },
    icon: DAGBOARD_VIZ_ICON,
    get placeholder() {
      return t('A candlestick chart of the prices');
    },
  },
];

/** Where this browser keeps the choice made last. */
export const MAKE_CHOICE_KEY = 'microquant.make.choice';

/** The choice that `kind` names, or the default for anything else, such as a stored value the app can't read. */
export function makeChoice(kind: unknown): MakeChoice {
  return MAKE_CHOICES.find((choice) => choice.kind === kind) ?? MAKE_CHOICES[0]!;
}

/** The docs' page on widget packages, which an Input or Viz Brick comes in when it isn't built in. */
export const WIDGET_DOCS = 'widgets';

/**
 * What the assistant is asked for a Link Brick, from what the user wants to connect to: the prompt
 * that the single-user assistant knows by its start, and that says what a Link Brick is to
 * one that doesn't.
 */
export function linkBrickPrompt(text: string): string {
  const target = text.replace(/^connect to\s+/i, '');
  return (
    `${LINK_BRICK_PROMPT}a brick that is a client of an API, a file or a database, with requests, a timeout and ` +
    `errors that say what went wrong, no key in its code, and \`brick_kind = 'link'\` at module level. Connect to ${target}`
  );
}

/** Whether Make's dialog is open. The sidebar's layout draws it, so it's on every page with the sidebar. */
export const useMakeDialog = create<{ opened: boolean }>(() => ({ opened: false }));

export function openMakeDialog() {
  useMakeDialog.setState({ opened: true });
}

/**
 * Opens Make's dialog on `kind`, which becomes the choice made last, as the Link Brick picker's
 * Make a Link Brick does. The dialog's form reads the choice as it opens.
 */
export function openMakeDialogOn(kind: MakeKind) {
  try {
    window.localStorage.setItem(MAKE_CHOICE_KEY, JSON.stringify(kind));
  } catch {
    // Storage the browser blocks: the dialog opens on the choice it has
  }
  openMakeDialog();
}

export function closeMakeDialog() {
  useMakeDialog.setState({ opened: false });
}
