// The AI vendor's review of the files, which the user asks for: its step, and the handlers that
// start and stop it. Only the latest review's answer is shown, and closing the dialog stops it.
import { useEffect, useRef, useState } from 'react';
import type {
  CodeReview,
  CodeReviewFile,
  CodeReviewResult,
  CodeReviewUpdate,
  CodeScan,
} from '@microquant/api-core';

import { rejectionMessage } from '../../../backend/errors.ts';

type Review =
  | { step: 'idle' }
  | { step: 'reviewing' }
  | { step: 'reviewed'; review: CodeReviewResult }
  | { step: 'failed'; message: string };

/** The review's step, and `ask` to send the files with the scan's findings, or `stop` to drop it. */
export function useReview(
  codeReview: CodeReview,
  {
    name,
    description,
    sent,
    update,
  }: {
    name: string;
    description: string;
    sent: CodeReviewFile[];
    update?: CodeReviewUpdate;
  }
) {
  // ** local state ** //
  const [review, setReview] = useState<Review>({ step: 'idle' });
  // Each review starts a flow, and stopping ends it: an answer for an earlier flow is dropped
  const flow = useRef(0);
  const running = useRef<AbortController | undefined>(undefined);

  // ** handlers ** //
  const stop = () => {
    flow.current++;
    running.current?.abort(
      new DOMException('The review was stopped', 'AbortError')
    );
    running.current = undefined;
  };
  // Closing the dialog stops the review
  useEffect(() => {
    const reviews = running;
    return () =>
      reviews.current?.abort(
        new DOMException('The review was stopped', 'AbortError')
      );
  }, []);

  const ask = async (findings: CodeScan) => {
    stop();
    const current = flow.current;
    const controller = new AbortController();
    running.current = controller;
    setReview({ step: 'reviewing' });
    try {
      const answer = await codeReview.review(
        {
          title: name,
          description,
          files: sent,
          findings,
          ...(update && { update }),
        },
        controller.signal
      );
      if (flow.current === current) {
        setReview({ step: 'reviewed', review: answer });
      }
    } catch (error) {
      if (flow.current === current) {
        setReview({ step: 'failed', message: await rejectionMessage(error) });
      }
    } finally {
      if (running.current === controller) running.current = undefined;
    }
  };

  return { review, setReview, stop, ask };
}
