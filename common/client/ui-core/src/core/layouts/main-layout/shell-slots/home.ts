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
  /**
   * The sample the welcome's Open a sample opens, its first and most prominent action, so a first
   * visit is one click from a dagboard that runs. Without it, the welcome has no Open a sample.
   */
  featured?: PageLink;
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
   * Called once the home shows what it loaded, the welcome or the dagboards, which `welcome` says,
   * before the browser paints it, such as for the edition to take over from a copy of the home that
   * showed first.
   */
  shown?: (welcome: boolean) => void;
}
