// What a sync asked for by the window says of the status's review: whether the user agreed to it,
// or keeps the working copy's side of it, and the requests the driver refuses before it syncs.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { SyncFolderRequest, SyncReview } from '@microquant/contracts/storage';
import type { SyncOptions } from '../sync.ts';

/** What the user said of the status's review: they agreed to it, or keep the working copy's side. */
export type Agreed = Pick<SyncOptions, 'confirmed' | 'keep'>;

/** The refusal of a request that both confirms the review and keeps the working copy's side, with INVALID_ARGUMENT, or undefined. */
export function bothRefused(request: SyncFolderRequest): RpcError | undefined {
  return request.confirm === true && request.keep === true
    ? new RpcError(Code.INVALID_ARGUMENT, 'A sync either confirms the review or keeps the browser\'s versions, not both')
    : undefined;
}

/**
 * The refusal, with FAILED_PRECONDITION, of `keep` for a first sync with a folder that keeps no
 * other workspace, which keeps all of the working copy's work already, or undefined.
 */
export function keepRefused(request: SyncFolderRequest, review: SyncReview | undefined, folder: string): RpcError | undefined {
  return request.keep === true && review?.first !== undefined && review.first.another === undefined
    ? new RpcError(Code.FAILED_PRECONDITION, `The first sync with ${folder} keeps all of this browser's work already: continue or cancel it`)
    : undefined;
}

/**
 * What the sync does with the review the last sync stopped at: what the user agreed to, with
 * `confirm`, the working copy's side, with `keep`, or neither, so it stops again. Undefined where
 * the last sync stopped for nothing.
 */
export function agreedTo(request: SyncFolderRequest, review: SyncReview | undefined): Agreed | undefined {
  return review && (request.confirm === true ? { confirmed: review } : request.keep === true ? { keep: review } : {});
}
