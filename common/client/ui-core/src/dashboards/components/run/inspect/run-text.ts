import { dateTimeFormat, numberFormat, t } from '@microquant/model/core/i18n/locale';

import type { NodeRunState } from '../../../providers/DagboardProvider/utils/runProgress.ts';
import { formatElapsed } from '../run-utils.ts';

/** "0.4s", or from a minute on as the run indicator says it, in the chosen formats */
function formatDuration(ms: number): string {
  return ms < 60_000
    ? numberFormat({
        style: 'unit',
        unit: 'second',
        unitDisplay: 'narrow',
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(ms / 1000)
    : formatElapsed(ms);
}

/** The node's state, said in words, with how long it took from its run's start once it has one */
export function describeNodeState(
  state: NodeRunState | undefined,
  tookMs: number | undefined
): string {
  const took = tookMs !== undefined ? formatDuration(tookMs) : undefined;
  switch (state) {
    case undefined:
      return t('Not run yet');
    case 'queued':
      return t('Queued, waiting for its inputs');
    case 'running':
      return t('Running');
    case 'done':
      return took === undefined ? t('Done') : t('Done in {took}', { took });
    case 'failed':
      return took === undefined ? t('Failed') : t('Failed in {took}', { took });
    case 'cancelled':
      return t('Cancelled before it finished');
  }
}

/**
 * A wire's source and its state, in a line: a message for each state, so the state is in the case
 * its language writes it after the name, lowercase in English and German's nouns capitalised
 */
export function describeSourceState(
  name: string,
  state: NodeRunState | undefined,
  tookMs: number | undefined
): string {
  const took = tookMs !== undefined ? formatDuration(tookMs) : undefined;
  switch (state) {
    case undefined:
      return t('Its source, {name}: not run yet', { name });
    case 'queued':
      return t('Its source, {name}: queued, waiting for its inputs', { name });
    case 'running':
      return t('Its source, {name}: running', { name });
    case 'done':
      return took === undefined
        ? t('Its source, {name}: done', { name })
        : t('Its source, {name}: done in {took}', { name, took });
    case 'failed':
      return took === undefined
        ? t('Its source, {name}: failed', { name })
        : t('Its source, {name}: failed in {took}', { name, took });
    case 'cancelled':
      return t('Its source, {name}: cancelled before it finished', { name });
  }
}

/** When a run gave a node its results, to the second, since runs come often */
export function runTime(at: number): string {
  return dateTimeFormat({ dateStyle: 'medium', timeStyle: 'medium' }).format(
    at
  );
}
