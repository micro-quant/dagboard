// The edition's part of the shared shell's home: the welcome's headline and the samples.
import type { ComponentType, ReactNode } from 'react';

/** The welcome's headline and the line under it, such as dagboard.ai's, or an org's. */
export interface HomeHero {
  title: ReactNode;
  subtitle?: ReactNode;
}

/**
 * A link to a page: a route of the router's, or, with `reloadDocument`, a page the host serves outside
 * the router, which the link loads, such as the single-user app's gallery.
 */
export interface PageLink {
  to: string;
  reloadDocument?: boolean;
}

/** The edition's samples on the home, such as the single-user app's. */
export interface HomeSamples {
  /** The page of all the samples, which the row's All samples, the welcome's See all and the prompt's Link AI open. */
  gallery: PageLink;
  /** How many samples the gallery has, which the welcome's See all says. */
  useCount: () => number;
  /** The welcome's one row of samples to open. */
  Cards: ComponentType;
  /** The home's row's chips, one for each sample, which opens it, once the workspace has a dagboard. */
  Chips: ComponentType;
  /**
   * The samples of the sources the user added, a row of each source's under the home's row and the
   * welcome's, since the gallery has only the edition's own. Without it, none.
   */
  Sources?: ComponentType;
}

/** The edition's part of the shared shell's home. */
export interface HomeSlot {
  /** Without it, the welcome's headline is the shell's own, with no line under it. */
  hero?: HomeHero;
  /** Without them, the home has no samples' row, and the welcome no samples. */
  samples?: HomeSamples;
  /**
   * A line under the welcome's headline, such as the single-user app's offer of the browser's
   * language. It takes no room, so the welcome doesn't move as it shows.
   */
  HeroNote?: ComponentType;
  /**
   * A banner at the welcome's top, above its headline, such as the single-user app's notice of a
   * launch on the days it's for. It takes no room, so the welcome doesn't move as it shows. It renders
   * nothing on the other days.
   */
  Banner?: ComponentType;
  /** A button at the start of the welcome's chips, under the prompt, such as one that opens the samples. */
  PromptAction?: ComponentType;
  /** What the welcome shows under its chips, such as what to expect of the edition. */
  UnderPrompt?: ComponentType;
  /** A section at the welcome's end, after "New here?", such as the community's links. */
  End?: ComponentType;
  /**
   * Called once the home shows what it loaded, the welcome or the dagboards, which `welcome` says,
   * before the browser paints it, such as for the edition to take over from a copy of the home that
   * showed first.
   */
  shown?: (welcome: boolean) => void;
}
