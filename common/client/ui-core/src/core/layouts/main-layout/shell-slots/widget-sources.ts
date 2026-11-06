// The edition's part of the Settings dialog's Widgets section: its own kinds of sources, its
// words for sources the user doesn't choose, and what Remove says of a package that goes with others.
import type { WidgetRecord } from '@microquant/contracts/widget-packages';

/**
 * A kind of widget package source of the edition's own, beside npm's, such as a catalogue
 * of its own. The Widgets section lists a source of it with no Remove, installs from it with no
 * publisher to allow, and says what it installed by the name asked, which may stand for several
 * packages.
 */
export interface WidgetSourceKind {
  /** What the section calls it, in Sources, the source picker and what an install says, such as "Acme's catalogue". */
  name: string;
  /** What Sources says of it after its host, such as "signed by Acme". */
  detail: string;
  /** Install's help while it's the source picked. */
  help: string;
}

/**
 * The Widgets section's words for a backend whose sources and publishers the user doesn't choose,
 * such as an org's, which its admins choose.
 */
export interface WidgetSourcesWords {
  /** Whose sources a package comes from, in the intro, such as "one of your organization's sources". */
  sources: string;
  /** Who allows the publishers, after "a publisher", such as "your organization allows". */
  allows: string;
  /** What Sources says it lists. */
  sourcesHelp: string;
  /** What Publishers says it lists. */
  publishersHelp: string;
  /** What Install says while there's no source. */
  noSource: string;
  /** What Install says while there's no publisher. */
  noPublisher: string;
}

/** What Remove asks and says for a package that goes with others, which it removes with them. */
export interface WidgetRemoval {
  /** The question, such as "Remove the Acme pack?". */
  title: string;
  text: string;
}

/** The edition's part of the Settings dialog's Widgets section. */
export interface WidgetSourcesSlot {
  /** The edition's own kinds of sources, by kind. A source of another kind than npm's and these is named by its URL. */
  kinds?: Record<string, WidgetSourceKind>;
  /** The words for sources and publishers the user doesn't choose. */
  words?: WidgetSourcesWords;
  /**
   * Why the user can't install a package, or nothing when they can, so the section says so before
   * any download, such as for a member of an org who may not. Without it, the user can.
   */
  useCannotInstall?: () => string | undefined;
  /**
   * For a package that goes with others, which Remove removes with it, what Remove asks and says.
   * Without it, or with nothing for a package, Remove names the package alone.
   */
  removal?: (record: WidgetRecord) => WidgetRemoval | undefined;
}
