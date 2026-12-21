// What the assistant needs from the edition: what it needs before it can answer, its setup dialog's
// form, and the ways on when the managed AI credits run out.
import type { AiVendor } from '@microquant/contracts/assistant';
import type { ComponentType, ReactNode } from 'react';

/** What the assistant needs before it can answer, such as the user's own AI key, for an edition that asks for it. */
export interface AssistantSetup {
  /** Whether the assistant can take questions. */
  useReady: () => boolean;
  /** What the assistant's panel shows in place of its input until `useReady()` is true. */
  Setup: ComponentType;
  /**
   * The dialog that sets it up, such as Set up AI, which the conversion of code is until `useReady()`
   * is true, then goes on, so no dialog opens another.
   */
  dialog: { title: ReactNode; Form: ComponentType<AssistantSetupFormProps> };
  /**
   * Opens where the AI is set up, such as Settings → AI, when the AI vendor refuses the user's key.
   * Without it, the assistant only says so.
   */
  open?: () => void;
}

/**
 * A way on when the managed AI credits run out, such as buying more: a page it opens,
 * or something it does, such as opening a dialog.
 */
export type AssistantCreditsOffer = { label: string } & (
  | {
      /** The page it opens, as the edition's router takes it. */
      to: string;
    }
  | { onClick: () => void }
);

/** The setup dialog's form, whose two buttons the flow that shows it names. */
export interface AssistantSetupFormProps {
  /** The main button, which sets the assistant up, such as Continue. */
  action: string;
  /** The other button, such as Not now. */
  dismiss: string;
  onDismiss: () => void;
  /** Called once the form has set the assistant up, such as with a new key. */
  onLinked?: () => void;
  /** The AI provider to show first, such as the one picked on the edition's site. */
  initialVendor?: AiVendor;
  /** Called when the form leaves the dialog for another place, such as the account's page. */
  onLeave?: () => void;
}
