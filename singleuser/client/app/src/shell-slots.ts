// The app's parts of ui-core's shell:
// - its parts of the sidebar, the one menu, which has what the header's main menu had, and its
//   keyboard shortcuts, and the spotlight's Make…;
// - its home's headline and samples;
// - the Set up AI card the assistant shows until an AI is set up, or, while a local AI app is
//   connected, the AI app's card in its place;
// - its sections of the Settings dialog;
// - the dagboard toolbar, with Start over in a sample's ⋯, and its widgets as cards;
// - the spotlight's words;
// - its version and its third-party licences;
// - the editors' Monaco and the icon picker's search, from its own files;
// - which edition the first-use tips are for;
// - the outside widgets' frame;
// - the docs, with their results in Search;
// - the site's pages of the docs and the legal documents, and its part of Learn more;
// - what the assistant offers when a subscriber's AI credits run out, with the paid side's offers
//   where the paid build fills the slot (`#paid`);
// - and the paid side's rate card and plans' titles.
//
// Settings has Widgets only where this browser's flag turns it on.
//
// There's no account, no bucket or runtime to pick when saving, no origin beside a brick other
// than ui-core's, and no devtools.
//
// In an AI client's frame, where the client is the assistant, the app has no assistant of its
// own, and so no AI key.
import { PAID } from '#paid';
import { DocsResults } from '@microquant/app-shell/docs/DocsResults.tsx';
import { ASSISTANT_SETUP, openAiSettings, useAiLinked } from '@microquant/app-shell/link-ai.tsx';
import { MAKE_ICON, openMakeDialog, openMakeDialogOn } from '@microquant/app-shell/make/make.ts';
import { t } from '@microquant/model/core/i18n/locale';
import { useHasAssistant } from '@microquant/ui-core/core/ai-assistant/hooks/useAskAssistant.ts';
import { CONVERT_CODE_ICON, useCodeImportStore } from '@microquant/ui-core/core/code-import/useCodeImportStore.ts';
import useOverlayStore from '@microquant/ui-core/core/hooks/useOverlayStore.ts';
import type {
  AssistantCreditsOffer,
  ButtonMenuItem,
  KeyboardShortcut,
  SearchWords,
  ShellSlots,
  SidebarFootItem,
  SidebarItem,
} from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { PAGE_SHORTCUTS } from '@microquant/ui-core/core/overlays/KeyboardShortcutsModal.tsx';
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { FRAME_DOCUMENT, FRAME_FILE, FRAME_POLICY } from '@microquant/widget-sdk/frame-document.ts';
import { AI_APPS_PART, AI_SETTINGS, AiSetupWaysForm } from './ai-settings.tsx';
import { trackShellEvent } from './analytics.ts';
import { APP_BASE, FOREIGN_PAGE } from './app-origin.ts';
import { APP_MARK } from './brand-mark.ts';
import { APP_DOCS } from './docs/app-docs.ts';
import { SECRETS_TAB, VARIABLES_TAB } from './environment/tabs.tsx';
import { widgetsSettingsOn } from './flags.ts';
import { frameDocumentUrl } from './foreign-page.ts';
import { APP_HOME } from './home/app-home.tsx';
import { searchIcons } from './icons/search.ts';
import { APP_LEARN_MORE } from './learn-more.ts';
import { AssistantSetup } from './local-ai/AssistantSetup.tsx';
import { useAiAppConnected } from './local-ai/started.ts';
import { APP_SETTINGS_SECTIONS } from './settings-sections.tsx';
import { GALLERY, LANDING, SITE_PAGES } from './site-pages.ts';
import { useStartOver } from './start-over.tsx';

/**
 * What Make's dialog offers beside its choices: the conversion of a notebook or code,
 * once ui-core's overlays offer it.
 */
const SIDEBAR_NEW: SidebarItem[] = [
  {
    get title() {
      return t('Convert a notebook or code');
    },
    icon: CONVERT_CODE_ICON,
    type: 'button',
    onClick: () => useOverlayStore.getState().setActiveOverlay({ type: 'convertCode' }),
    disabled: false,
    useShown: () => useCodeImportStore((state) => state.available),
  },
];

/** The samples, above the recent dagboards, which load the gallery, the site's page. */
const SIDEBAR_SECTIONS: SidebarItem[] = [
  {
    get title() {
      return t('Samples');
    },
    icon: 'tabler:template',
    type: 'anchor',
    href: GALLERY.to,
    reloadDocument: GALLERY.reloadDocument,
  },
];

/**
 * At the sidebar's foot: Set up AI, until an AI is set up, which opens Settings → AI on the way it
 * opens on by itself, as the Set up AI dialog does, the recommended one until one is picked or in use;
 * and while a local AI app is connected, the AI app in its place, which opens the part with the AI
 * apps, where it disconnects. The AI app is asked in that app, so Set up AI, which is for the
 * assistant, waits until it disconnects. Then Visit website, which leads to the landing page. The
 * theme is in Settings' Appearance.
 */
const SIDEBAR_FOOT: SidebarFootItem[] = [
  {
    get title() {
      return t('Set up AI');
    },
    icon: 'tabler:cpu',
    type: 'button',
    onClick: () => openSettings(AI_SETTINGS.id),
    disabled: false,
    get status() {
      return t('Not set up');
    },
    // Only once the status is read, so it doesn't show for a moment while an AI is linked
    useShown: () => {
      const hasAssistant = useHasAssistant();
      const linked = useAiLinked();
      const aiApp = useAiAppConnected();
      return hasAssistant && linked?.linked === false && !aiApp;
    },
  },
  {
    get title() {
      return t('AI app');
    },
    icon: 'tabler:plug-connected',
    type: 'button',
    onClick: () => openSettings(AI_APPS_PART),
    disabled: false,
    get status() {
      return t('Connected');
    },
    useShown: useAiAppConnected,
  },
  // Back to the landing page, last, by Settings
  {
    get title() {
      return t('Visit website');
    },
    icon: 'tabler:world',
    type: 'anchor',
    href: LANDING.to,
    reloadDocument: LANDING.reloadDocument,
  },
];

/** Search, which the spotlight's ⌘ + K opens, and Make, which N opens. */
const APP_SHORTCUTS: KeyboardShortcut[] = [
  {
    get pages() {
      return t('All');
    },
    places: ['everywhere'],
    shortcut: '⌘ + K',
    get action() {
      return t('Search');
    },
    get description() {
      return t('Opens Search, to find a dagboard or a Logic Brick.');
    },
  },
  {
    get pages() {
      return t('All');
    },
    places: ['everywhere'],
    shortcut: 'N',
    get action() {
      return t('Make');
    },
    get description() {
      return t('Opens Make: a dagboard, a Logic Brick, a Link Brick, an Input Brick or a Viz Brick. Not while you type in a field.');
    },
  },
];

/** The app's, then the pages' that every edition has, as Learn more's Keyboard shortcuts lists them, the only place that shows them. */
const SHORTCUTS: KeyboardShortcut[] = [...APP_SHORTCUTS, ...PAGE_SHORTCUTS];

/** The spotlight's Make…, which opens Make's dialog. */
const SPOTLIGHT_ACTIONS: ButtonMenuItem[] = [
  {
    get title() {
      return t('Make…');
    },
    icon: MAKE_ICON,
    get description() {
      return t('A dagboard, a Logic Brick, a Link Brick, an Input Brick or a Viz Brick');
    },
    type: 'button',
    onClick: openMakeDialog,
    disabled: false,
  },
];

/** With the assistant's: its sidebar opens and closes with ⌘ + I, and Enter sends what you ask it. */
const ASSISTANT_SHORTCUTS: KeyboardShortcut[] = [
  ...APP_SHORTCUTS,
  {
    get pages() {
      return t('All');
    },
    places: ['assistant'],
    shortcut: '⌘ + I',
    get action() {
      return t('Assistant');
    },
    get description() {
      return t("Opens or closes the assistant's sidebar, beside the page. Not while you type in a field.");
    },
  },
  {
    get pages() {
      return t('Assistant');
    },
    places: ['assistant'],
    shortcut: 'Enter',
    get action() {
      return t('Send');
    },
    get description() {
      return t('Sends what you typed in the assistant to it.');
    },
  },
  ...PAGE_SHORTCUTS,
];

/**
 * The spotlight's words, which are the app's: its dagboards, "None yet" for a group with
 * none, and Search shows for its setting in Settings → Appearance. Make… creates, so the
 * groups have no New button.
 */
const SEARCH_WORDS: SearchWords = {
  categories: {
    dashboards: {
      get name() {
        return t('Dagboards');
      },
    },
  },
  get empty() {
    return t('None yet');
  },
  get noMatch() {
    return t('No matches');
  },
  // In the chosen language, as Settings, whose text is extracted, shows it
  get resultsLabel() {
    return t('Search shows');
  },
};

/** The editors' Monaco, from the app's own chunk. */
const loadMonaco = () => import('./monaco.ts').then(({ monaco }) => monaco);

/** The paid build's offers: none in the free build. */
const useNoOffers = (): AssistantCreditsOffer[] => NO_OFFERS;
const NO_OFFERS: AssistantCreditsOffer[] = [];

/**
 * What the assistant's panel offers once a subscriber's AI credits run out: the paid side's
 * offers, where the paid build fills the slot (`#paid`), then the user's own key, which is never
 * charged.
 */
const usePaidOffers: () => AssistantCreditsOffer[] = PAID.ui?.useCreditsOffers ?? useNoOffers;

function useCreditsOffers(): AssistantCreditsOffer[] {
  const paid = usePaidOffers();
  // Their labels follow the language
  useLocaleChoice();
  return [...paid, { label: t('Use your own key'), onClick: openAiSettings }];
}

/** The one user owns the workspace, so they can edit its appearance. */
const useCanEditAppearance = () => true;

export const APP_SHELL_SLOTS: ShellSlots = {
  sidebarNew: SIDEBAR_NEW,
  sidebarSections: SIDEBAR_SECTIONS,
  sidebarFoot: SIDEBAR_FOOT,
  // dagboard.ai's headline and tagline on the welcome, and the samples on the home
  home: APP_HOME,
  shortcuts: ASSISTANT_SHORTCUTS,
  useCanEditAppearance,
  settingsSections: APP_SETTINGS_SECTIONS,
  // Settings → Environments' Variables, which this browser keeps for the bricks
  environmentTabs: [VARIABLES_TAB, SECRETS_TAB],
  // The Set up AI dialog offers the same ways to use AI as Settings → AI
  assistantSetup: { ...ASSISTANT_SETUP, Setup: AssistantSetup, dialog: { ...ASSISTANT_SETUP.dialog, Form: AiSetupWaysForm } },
  // A subscriber's own AI credits, and what to do when they run out
  assistantCreditsOwner: 'user',
  // The paid side's rate card and plans' titles, where the build has it (#paid)
  rateCard: PAID.rateCard,
  planTitles: PAID.planTitles,
  useAssistantCreditsOffers: useCreditsOffers,
  // and what the paid side says under its offers
  ...(PAID.ui !== null && { AssistantCreditsNote: PAID.ui.CreditsNote }),
  // The shell's events, in the app's Plausible
  track: trackShellEvent,
  // Edit, Graph, Share (with PDF) and Full screen above each dagboard
  dagboardToolbar: true,
  // One card per widget, with the brick it waits on in its corner, as dagboard.ai's canvas draws them
  dagboardCards: true,
  // Start over in a sample's ⋯
  useDagboardItems: useStartOver,
  searchWords: SEARCH_WORDS,
  spotlightActions: SPOTLIGHT_ACTIONS,
  // The docs' pages and headings that match, after the dagboards and bricks
  SpotlightResults: DocsResults,
  // The Link Brick picker's Make a Link Brick opens Make on Link Brick
  makeLinkBrick: () => openMakeDialogOn('link'),
  // The first-app tutorial's end opens Make
  tips: { edition: 'single-user', make: openMakeDialog },
  // The pending screens draw the branded loader, as index.html's splash does
  loaderMark: APP_MARK,
  version: __APP_VERSION__,
  // vite/licenses.ts writes it into the build
  licenses: `${APP_BASE}licenses.txt`,
  learnMore: APP_LEARN_MORE,
  // The docs, which Search finds, and the legal documents are the site's pages
  docs: APP_DOCS,
  sitePages: SITE_PAGES,
  loadMonaco,
  searchIcons,
  // vite/widget-frame.ts writes it into the build, and vite/headers.ts gives it its headers. In an
  // AI client's frame, it's the frame's document in a blob: URL with its policy (foreign-page.ts)
  widgetFrame: FOREIGN_PAGE ? frameDocumentUrl(FRAME_DOCUMENT, FRAME_POLICY) : `${APP_BASE}${FRAME_FILE}`,
  // Settings → Widgets, only where this browser's flag turns it on (flags.ts)
  get widgetsSettings() {
    return widgetsSettingsOn();
  },
};

/**
 * The app's slots in an AI client's frame: no assistant of its own, so no Set up AI at
 * the sidebar's foot or in Settings, and no assistant's setup; and no Home section, since the
 * frame opens at the page of the call it shows.
 */
export const FRAME_SHELL_SLOTS: ShellSlots = {
  ...APP_SHELL_SLOTS,
  sidebarFoot: [],
  settingsSections: [],
  assistantSetup: undefined,
  assistant: false,
  shortcuts: SHORTCUTS,
};
