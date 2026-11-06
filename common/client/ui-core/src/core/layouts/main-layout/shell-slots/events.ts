// The events that the shared app shell counts, for the edition's analytics.

/**
 * The events that the shared app shell counts, each with its props: the edition's analytics
 * name them so.
 */
export interface ShellEvents {
  /** The prompt's Go, which asks the assistant to build a dagboard. */
  'Prompt sent': Record<string, never>;
  /** An AI set up in Settings → AI or its dialog, by the provider's name, or `credits`. */
  'AI linked': { provider: string };
}
