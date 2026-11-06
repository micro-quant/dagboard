// A move's state, from reading the version to the replaces: the reviews of what it changes, read
// once it opens, the user's trust, then the mapping step of each brick whose API it breaks.
import { useEffect, useRef, useState } from 'react';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import type { GitVersionReview } from '@microquant/contracts/sources';
import type { Wiring } from '@microquant/model/dashboards/utils/slot-mapping';

import { useBackend } from '../../../../../core/backend/BackendProvider.tsx';
import { rejectionMessage } from '../../../../../core/backend/errors.ts';
import { gitBrickId } from '../git-versions.ts';
import {
  bricksOf,
  following,
  planMove,
  reviewedMetadata,
  versionsFrom,
  type MoveFrom,
  type Planned,
  type Replacement,
  type VersionMove,
} from './move-plan.ts';

/** Where a move is: reading the version, failed, the review of each version it moves from, a brick's mapping, or nothing to move. */
export type Step =
  | { step: 'reading' }
  | { step: 'failed'; message: string }
  | {
      step: 'review';
      /** What the version changes from each version the move's nodes are at, in turn. */
      reviews: GitVersionReview[];
      at: number;
      failed?: string;
    }
  | { step: 'mapping'; planned: Planned[]; at: number; mapped: Replacement[] }
  | { step: 'missing'; planned: Planned[] };

/**
 * A move of `move`'s nodes: its step, whether its version is being trusted, the versions it
 * moves from, and its actions: reading the version again, trusting it once reviewed, showing a
 * review, and going on from a brick once it's mapped. Once no brick is left to map, the move
 * hands its replaces to `onReplace`.
 */
export function useVersionMove(
  move: VersionMove,
  wiring: Wiring,
  onReplace: (replacements: Replacement[]) => void
): {
  step: Step;
  trusting: boolean;
  froms: MoveFrom[];
  read: () => Promise<void>;
  trust: (reviews: GitVersionReview[]) => Promise<void>;
  review: (reviews: GitVersionReview[], at: number) => void;
  next: (planned: Planned[], at: number, mapped: Replacement[]) => void;
} {
  const { workspaceSources: sources, functionCatalog } = useBackend();
  const [step, setStep] = useState<Step>({ step: 'reading' });
  const [trusting, setTrusting] = useState(false);
  // Each read starts a flow, and closing ends it: an answer for an earlier flow is dropped
  const flow = useRef(0);
  const bricks = bricksOf(move).map(({ path }) => path);
  const froms = versionsFrom(move);

  // The plan once the version is trusted, by the metadata the reviews have, or the version gives
  const plan = async (reviews: GitVersionReview[] = []) => {
    const current = flow.current;
    const metadata = new Map<string, FunctionMetadataJson | undefined>();
    for (const path of bricks) {
      const reviewed = reviewedMetadata(reviews, path);
      if (reviewed.kept) {
        metadata.set(path, reviewed.metadata);
      } else {
        const info = await functionCatalog.get(
          gitBrickId(move.repo, move.commit, path)
        );
        metadata.set(path, info?.metadata ?? undefined);
      }
    }
    if (current !== flow.current) return;
    next(
      planMove(move, wiring, (path) => metadata.get(path)),
      0,
      []
    );
  };

  // The next brick that maps, from `at`, or the replaces once none is left
  const next = (planned: Planned[], at: number, mapped: Replacement[]) => {
    const then = following(planned, at, mapped, wiring);
    if (then.step === 'mapping') {
      setStep({ step: 'mapping', planned, at: then.at, mapped });
      return;
    }
    if (then.step === 'missing') {
      setStep({ step: 'missing', planned });
      return;
    }
    onReplace(then.replacements);
  };

  const read = async () => {
    const current = ++flow.current;
    setStep({ step: 'reading' });
    try {
      if (move.trusted || froms.length === 0) {
        await plan();
        return;
      }
      const reviews: GitVersionReview[] = [];
      for (const from of froms) {
        reviews.push(
          await sources!.reviewGitVersion!({
            repo: move.repo,
            from: from.commit,
            to: move.commit,
            bricks: from.bricks,
          })
        );
      }
      if (current === flow.current) {
        setStep({ step: 'review', reviews, at: 0 });
      }
    } catch (error) {
      if (current === flow.current) {
        setStep({ step: 'failed', message: await rejectionMessage(error) });
      }
    }
  };

  useEffect(() => {
    void read();
    return () => {
      flow.current++;
    };
  }, []);

  const trust = async (reviews: GitVersionReview[]) => {
    setTrusting(true);
    try {
      await sources!.trustGitVersion!({
        repo: move.repo,
        commit: move.commit,
        ...(move.tag !== undefined && { tag: move.tag }),
      });
      setStep({ step: 'reading' });
      await plan(reviews);
    } catch (error) {
      const failed = await rejectionMessage(error);
      setStep((shown) =>
        shown.step === 'review'
          ? { ...shown, failed }
          : { step: 'failed', message: failed }
      );
    } finally {
      setTrusting(false);
    }
  };

  const review = (reviews: GitVersionReview[], at: number) =>
    setStep({ step: 'review', reviews, at });

  return { step, trusting, froms, read, trust, review, next };
}
