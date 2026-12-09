// The steps of the code import's modal, each with what it shows, and the step that a conversion's
// result opens at.
import type {
  BundlePreview,
  Bundles,
  CodeImportOperation,
  CodeImportReport,
  CodeImportResult,
  CodeImportSaved,
  CodeImportSource,
} from '@microquant/api-core';
import type { QueryClient } from '@tanstack/react-query';

import { refreshImported } from '../bundles/imported-queries.ts';

export type Step =
  | { step: 'pick'; note?: string }
  /** A conversion the assistant's panel ran, while its review opens. */
  | { step: 'opening' }
  /** A conversion that may cost more than it runs without asking, with its estimate's range. */
  | { step: 'confirm-cost'; low: number; high: number }
  | { step: 'converting'; name: string; operations: CodeImportOperation[] }
  | ReviewStep
  | SavedStep
  | { step: 'gave-up'; answer: string }
  /** `keyRefused` when the AI vendor refused the user's key, which the edition's setup changes. */
  | { step: 'failed'; message: string; keyRefused?: boolean }
  /** The edition's setup, to set another key after the vendor refused one, over the same pick. */
  | { step: 'key'; message: string };

/** The review of a conversion's bundle, over its preview, on a backend with bundles. */
export interface ReviewStep {
  step: 'review';
  bundle: Uint8Array;
  report: CodeImportReport;
  preview: BundlePreview;
  /** The repo it read, for a repo's conversion. */
  source?: CodeImportSource;
  importing?: boolean;
  /** Why the import did less than asked, or why the bundle was previewed again. */
  note?: string;
  /** The backend's message when the import failed. */
  failed?: string;
}

/** What a backend without drafts saved, to keep or discard. */
export interface SavedStep {
  step: 'saved';
  report: CodeImportReport;
  saved: CodeImportSaved;
  source?: CodeImportSource;
  discarding?: boolean;
  /** The backend's message when discarding failed. */
  failed?: string;
}

export const PICK: Step = { step: 'pick' };

/**
 * The step that shows a conversion's result: what a backend without drafts saved, the review over
 * its bundle's preview, or the model's answer when it made no dagboard.
 */
export async function resultStep(
  result: CodeImportResult,
  bundles: Bundles | undefined,
  queryClient: QueryClient
): Promise<Step> {
  const { source } = result;
  if (result.report && result.saved) {
    // It's in the user's private folder already, so the lists show it
    refreshImported(queryClient);
    return {
      step: 'saved',
      report: result.report,
      saved: result.saved,
      source,
    };
  }
  if (!bundles || !result.bundle || !result.report) {
    return { step: 'gave-up', answer: result.answer };
  }
  const preview = await bundles.preview(result.bundle);
  return {
    step: 'review',
    bundle: result.bundle,
    report: result.report,
    preview,
    source,
  };
}
