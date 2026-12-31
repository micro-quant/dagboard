// The edition's parts of the shared shell, and the context that hands them to it. Each slot's own
// types are in shell-slots/ beside it, by the part of the shell they're for: the menus, the home,
// Settings and its Widgets section, the save forms, the spotlight, the shell's events, the
// assistant, the dagboards' pages, Replace brick…, Learn more, the docs and the Share dialog.
import {
  createContext,
  useContext,
  type ComponentType,
  type ReactNode,
} from 'react';
import type { CreditsCard } from '@microquant/contracts/credits';
import type { BrandMark } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import type { Monaco } from '@monaco-editor/react';

import type { DagboardResults } from '../../../dashboards/providers/DagboardProvider/utils/dagboard-results.ts';
import type { LiveResults } from '../../../dashboards/providers/DagboardProvider/utils/live-results.ts';
import type { CreditsOwner } from '../../ai-assistant/credits/credits.ts';
import type { EditionTips } from '../../tips/tip-sets.ts';
import { hotModuleReplacementWrapper } from '../../utils/hotModuleReplacementWrapper.ts';
import type { AssistantCreditsOffer, AssistantSetup } from './shell-slots/assistant.ts';
import type { DagboardGrouping, NotFoundDagboard, OpenDagboard } from './shell-slots/dagboards.ts';
import type { DocsSlot, SitePages } from './shell-slots/docs.ts';
import type { ShellEvents } from './shell-slots/events.ts';
import type { HomeSlot } from './shell-slots/home.ts';
import type { LearnMoreSlot } from './shell-slots/learn-more.ts';
import type {
  ButtonMenuItem,
  KeyboardShortcut,
  ShellAccount,
  SidebarFootItem,
  SidebarItem,
} from './shell-slots/menu.ts';
import type { RunOnlyBricks } from './shell-slots/run-only-bricks.ts';
import type { SavePickers } from './shell-slots/save-forms.ts';
import type { SearchWords } from './shell-slots/search.ts';
import type { EnvironmentTab, SettingsSection } from './shell-slots/settings.ts';
import type { ShareTabSlot } from './shell-slots/share.ts';
import type { WidgetSourcesSlot } from './shell-slots/widget-sources.ts';

export type {
  AssistantCreditsOffer,
  AssistantSetup,
  AssistantSetupFormProps,
} from './shell-slots/assistant.ts';
export type { DagboardGrouping, NotFoundDagboard, OpenDagboard } from './shell-slots/dagboards.ts';
export type { DocHeading, DocPage, DocsSlot, RenderedDoc, SitePages } from './shell-slots/docs.ts';
export type { ShellEvents } from './shell-slots/events.ts';
export type { HomeHero, HomeSamples, HomeSlot, PageLink } from './shell-slots/home.ts';
export type { LearnMoreSlot } from './shell-slots/learn-more.ts';
export type {
  ButtonMenuItem,
  KeyboardShortcut,
  MenuItem,
  SharedMenuGroup,
  ShortcutPlace,
  SidebarFootItem,
  SidebarItem,
} from './shell-slots/menu.ts';
export type { RunOnlyBricks } from './shell-slots/run-only-bricks.ts';
export type { SavePicker } from './shell-slots/save-forms.ts';
export type { SearchWords } from './shell-slots/search.ts';
export type { EnvironmentTab, SettingsSection } from './shell-slots/settings.ts';
export type { ShareTarget } from './shell-slots/share.ts';
export type {
  WidgetRemoval,
  WidgetSourceKind,
  WidgetSourcesSlot,
  WidgetSourcesWords,
} from './shell-slots/widget-sources.ts';

/**
 * The edition's parts of the shared shell: the header's menus and the side panels. The shell leaves out
 * what isn't supplied. Its hooks are called on every render of the part that shows them, so an edition
 * supplies one fixed value at the root, as it supplies its Scope and Backend.
 */
export interface ShellSlots {
  /**
   * What the sidebar's Make dialog offers beside its choices, such as the conversion of a notebook
   * or code.
   */
  sidebarNew?: SidebarItem[];
  /** The sidebar's entries above its recent dagboards and bricks, such as the samples. */
  sidebarSections?: SidebarItem[];
  /** The entries at the sidebar's foot, between Learn more and Settings, such as Set up AI. */
  sidebarFoot?: SidebarFootItem[];
  /**
   * The edition's part of the shared shell's home: the welcome's headline, and its samples.
   * Without it, the home has the shell's own headline, and no samples.
   */
  home?: HomeSlot;
  /**
   * The keyboard shortcuts that the shortcuts dialog lists, the only place that shows them,
   * with the dialog's PAGE_SHORTCUTS. Without them, studio's: ⌘ + K opens the spotlight.
   */
  shortcuts?: KeyboardShortcut[];
  /** The user card and logout, in the main menu and the mobile menu. */
  account?: ShellAccount;
  /**
   * Whether the appearance panel's fields can be edited. Without it they're read-only, and the
   * Settings dialog's Appearance has no button that opens the panel.
   */
  useCanEditAppearance?: () => boolean;
  /**
   * The edition's sections of the Settings dialog, first in its list, in this order. The shared
   * ones follow: Data, Appearance and Logic Bricks. Without them it has only the shared ones.
   */
  settingsSections?: SettingsSection[];
  /**
   * The edition's tabs of Settings → Environments, after its Info, such as the variables the
   * bricks get. Without them, the section shows its Info alone, with no tabs.
   */
  environmentTabs?: EnvironmentTab[];
  /** The edition's fields of the save forms. Without them, the forms have none. */
  savePickers?: SavePickers;
  /**
   * The edition's part of the Settings dialog's Widgets section: its own kinds of sources, its words
   * for sources the user doesn't choose, and why the user can't install. Without it, the
   * section's own.
   */
  widgetSources?: WidgetSourcesSlot;
  /**
   * Whether the Settings dialog has the Widgets section, for a backend that installs widget
   * packages. Without it, it has. The installed packages are drawn either way.
   */
  widgetsSettings?: boolean;
  /** The spotlight's words. Without them, studio's. */
  searchWords?: SearchWords;
  /**
   * The edition's actions at the top of the spotlight, which show while the search matches their
   * title, such as the single-user app's Make…. Without them, it has none. With one that
   * isn't disabled, it's how the user creates, so the categories have no New buttons.
   */
  spotlightActions?: ButtonMenuItem[];
  /**
   * The edition's own results of the spotlight's search, after the categories, such as the
   * single-user app's docs pages. It's given the search text, and shows while no category
   * is chosen. Without it, there are none.
   */
  SpotlightResults?: ComponentType<{ query: string }>;
  /**
   * Makes a Link Brick, which the Link Brick picker offers, such as the single-user app's
   * Make dialog on Link Brick. Without it, the offer opens a new brick's page, started from
   * the Link Brick template.
   */
  makeLinkBrick?: () => void;
  /**
   * Counts one of the shell's events in the edition's analytics, such as the single-user app's
   * Plausible. Without it, nothing is counted.
   */
  track?: <E extends keyof ShellEvents>(name: E, props: ShellEvents[E]) => void;
  /** What the assistant needs before it can answer. Without it the assistant's panel always takes questions. */
  assistantSetup?: AssistantSetup;
  /**
   * What the assistant's panel offers when the org's managed AI credits run out, to the users who
   * may take it, such as buying credits and setting the org's own AI engine. Without
   * it, or with none for the user, the panel tells them to ask an admin of the org.
   */
  useAssistantCreditsOffers?: () => AssistantCreditsOffer[];
  /**
   * What the panel says under those offers, such as the documents a purchase agrees to.
   * Without it, nothing.
   */
  AssistantCreditsNote?: ComponentType;
  /**
   * Whose managed AI credits the panel says they are: the org's, by default, or the user's own, in
   * an edition where each user has their own.
   */
  assistantCreditsOwner?: CreditsOwner;
  /**
   * The rate card of managed AI credits: the models each plan offers, which the assistant's model
   * picker and Settings → AI list, with what they cost. The card is the paid side's, so an edition
   * whose build has it supplies it. Without it, no plan offers a model.
   */
  rateCard?: CreditsCard;
  /** The plans' titles, by plan id, such as `Pro` for `pro`, as Settings → AI says them. Without it, or for a plan it doesn't name, the plan's id. */
  planTitles?: Readonly<Record<string, string>>;
  /**
   * Whether the app offers its own assistant: the header's button, Explain this dagboard in the
   * menu, and the tip that offers it. Without it, it does. An edition shown in an AI client's frame,
   * where the client is the assistant, sets it false.
   */
  assistant?: boolean;
  /**
   * Whether a dagboard's page has the toolbar: the way home and the dagboard's name, the
   * run status, and Edit, Graph, PDF, Share and Full screen, whose full view shows the
   * bricks' slots that the runtime graph leaves out. Without it the page has none, the graph always
   * shows the slots, and the menus lead to edit mode and the report.
   */
  dagboardToolbar?: boolean;
  /**
   * Whether a dagboard's widgets are one card each, as dagboard.ai's canvas draws them: a
   * panel is no box of its own, only its title, on the left, above its widgets; each widget's card
   * has its title on the left and rounder corners, and says in its corner which brick it waits on
   * while that brick runs; and the inputs are in a card of their own. Without it a panel is a
   * bordered card around its widgets' cards, whose titles are centred.
   */
  dagboardCards?: boolean;
  /**
   * The edition's items of the toolbar's ⋯ for the open dagboard, after Duplicate dagboard, such as
   * the single-user app's Start over for a sample. It's called on every render of the ⋯,
   * with the dagboard once it's saved, else undefined. Without it, there are none.
   */
  useDagboardItems?: (dagboard: OpenDagboard | undefined) => ButtonMenuItem[];
  /**
   * The edition's own groupings of the dagboard list, such as by org, which the Group by picker offers
   * before Bucket. Without it, the list groups by bucket alone.
   */
  useDagboardGroupings?: () => DagboardGrouping[];
  /**
   * The edition's reasons that the page of a dagboard not found lists for the dagboard it looked
   * for, such as missing permissions or the wrong bucket in studio's orgs. Without them,
   * it lists the shared ones alone, which name no bucket.
   */
  dagboardNotFoundReasons?: (dagboard: NotFoundDagboard) => string[];
  /**
   * Results on demand, for an edition whose backend keeps the computations it runs: a
   * dagboard's computes ask only for the nodes the view shows. Without it, they answer every node.
   */
  dagboardResults?: DagboardResults;
  /**
   * Live dagboards, for an edition whose server computes a saved dagboard again as outside sources
   * feed its inputs, and pushes the new results: a dagboard in view mode shows them as they come,
   * with a Live mark beside its pause, which stops the watch until resumed. Without it, no dagboard
   * is live.
   */
  liveResults?: LiveResults;
  /**
   * The bricks that the user may run but not read, which Replace brick… offers beside the ones the
   * dagboard may use, such as the bricks that another account lets the user run. Without it, every
   * brick is one the user may read, copy and compare.
   */
  runOnlyBricks?: RunOnlyBricks;
  /**
   * The edition's part of the first-use tips: which edition it is, and the tips it adds. Without
   * it, only the tips for every edition show.
   */
  tips?: EditionTips;
  /** The app's version, which the About dialog shows. */
  version?: string;
  /**
   * The URL of the third-party licences the app ships, which the About dialog links. Without it
   * About has no link.
   */
  licenses?: string;
  /**
   * The edition's part of the shared shell's Learn more: its pages, its links out, its legal
   * documents and what About says of it. Without it, Learn more has the shell's own items only.
   */
  learnMore?: LearnMoreSlot;
  /** The edition's docs. Without them, Learn more has no Docs, and Search finds none. */
  docs?: DocsSlot;
  /**
   * Where the host serves the edition's docs and legal pages, outside the router. Without it,
   * they're the shell's routes (`shellRoutes`), as studio's are.
   */
  sitePages?: SitePages;
  /**
   * Loads Monaco for the brick editor and the CSS editor. It's called once, when the first of them
   * opens. Without it they load Monaco from jsDelivr.
   */
  loadMonaco?: () => Promise<Monaco>;
  /**
   * The icons that match the dagboard icon picker's query, as `prefix:name`. Without it the picker
   * searches Iconify's API.
   */
  searchIcons?: (query: string) => Promise<string[]>;
  /**
   * The edition's wordmark for the branded loader, which the pending screens draw, taking
   * over the page's splash when it still shows. Without it they draw the bars, as studio's do.
   */
  loaderMark?: BrandMark;
  /**
   * The edition's tab of the Share dialog, first of its tabs, for what's kept where it's given, such
   * as studio's People. Without it the dialog has no such tab. A brick's page and the
   * dagboard list's spaces share through it too, with a Share of their own that opens it alone.
   * 
   */
  shareTab?: ShareTabSlot;
  /**
   * The URL of outside widgets' frame: `FRAME_FILE` of `@microquant/widget-sdk` at the
   * edition's base, which it serves with `FRAME_POLICY`. Without it, outside widgets don't run.
   */
  widgetFrame?: string;
}

const ShellSlotsContext = hotModuleReplacementWrapper(
  '__SHELL_SLOTS_CONTEXT__',
  createContext<ShellSlots | null>(null)
);

/** Provides the slots that `useShellSlots()` returns to the tree below it. */
export function ShellSlotsProvider({
  slots,
  children,
}: {
  slots: ShellSlots;
  children: ReactNode;
}) {
  return (
    <ShellSlotsContext.Provider value={slots}>
      {children}
    </ShellSlotsContext.Provider>
  );
}

export function useShellSlots(): ShellSlots {
  const slots = useContext(ShellSlotsContext);
  if (!slots) throw new Error('Missing ShellSlotsProvider in the tree');
  return slots;
}

/**
 * The slots, or none outside a `ShellSlotsProvider`: for the parts that also render without the shell,
 * as the brick editor does in studio's function page test.
 */
export function useShellSlotsIfAny(): ShellSlots {
  return useContext(ShellSlotsContext) ?? NO_SLOTS;
}

const NO_SLOTS: ShellSlots = {};
