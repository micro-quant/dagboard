// The events that the shared app shell counts, for the edition's analytics.

/**
 * The events that the shared app shell counts, each with its props: the edition's analytics
 * name them so. A prop is one of a few fixed words, never what the user wrote or named.
 */
export interface ShellEvents {
  /** The prompt's Go, which asks the assistant to build a dagboard. */
  'Prompt sent': Record<string, never>;
  /** An AI set up in Settings → AI or its dialog, by the provider's name, or `credits`. */
  'AI linked': { provider: string };
  /**
   * The dagboard computed again after the user changed an input or edited its bricks, once per
   * dagboard while the page is open (edit-runs.ts).
   */
  'Dagboard rerun after edit': Record<string, never>;
  /** A conversion's dagboard imported, or kept, by what it converted (conversionKind). */
  'Conversion done': { kind: 'notebook' | 'script' | 'project' | 'spreadsheet' | 'repo' };
  /**
   * A dagboard shared: Share's link copied, its PDF saved, the commands that push it copied or
   * Share via git's push, or the workspace downloaded.
   */
  'Dagboard shared': { method: 'link' | 'pdf' | 'git' | 'export' };
}
