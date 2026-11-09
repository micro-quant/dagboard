import { t } from '@microquant/model/core/i18n/locale';
import type { NodeRunState } from '../providers/DagboardProvider/utils/runProgress.ts';

// Kept apart from the graph, so that the run details panel, which the dagboard shows without the
// graph too, doesn't pull the graph out of its chunk

/**
 * A wire's run state: its source's, whose value it carries, or `idle` while the source
 * hasn't run, or was cancelled before it finished
 */
export type WireState = 'queued' | 'running' | 'done' | 'failed' | 'idle';

export const WIRE_STATE_LABELS: Record<WireState, string> = {
  get queued() {
    return t('Queued');
  },
  get running() {
    return t('Running');
  },
  get done() {
    return t('Done');
  },
  get failed() {
    return t('Failed');
  },
  get idle() {
    return t('Not run');
  },
};

export function wireStateOf(source: NodeRunState | undefined): WireState {
  return source === undefined || source === 'cancelled' ? 'idle' : source;
}

/**
 * Each state's colour in each scheme: on the light canvas a shade or two darker than on the dark
 * one, so that a wire, the only sign of which brick feeds which, is 3:1 or more against either
 */
export const WIRE_COLORS: Record<'light' | 'dark', Record<WireState, string>> = {
  light: {
    queued: 'var(--mantine-color-gray-6)',
    running: 'var(--mantine-color-orange-8)',
    done: 'var(--mantine-color-green-8)',
    failed: 'var(--mantine-color-red-6)',
    idle: 'var(--mantine-color-gray-6)',
  },
  dark: {
    queued: 'var(--mantine-color-gray-5)',
    running: 'var(--mantine-color-orange-6)',
    done: 'var(--mantine-color-green-6)',
    failed: 'var(--mantine-color-red-6)',
    idle: 'var(--mantine-color-gray-5)',
  },
};

/** The CSS variable for a state's colour, which the theme sets in each scheme */
export const wireColorVariable = (state: WireState) => `--mq-graph-wire-${state}`;

/** The theme's variables for the wires' colours in `scheme` */
export function wireColorVariables(
  scheme: 'light' | 'dark'
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(WIRE_COLORS[scheme]).map(([state, color]) => [
      wireColorVariable(state as WireState),
      color,
    ])
  );
}

/**
 * How a wire in `state` draws: dashed and moving while its source waits or runs, as before, and
 * solid once it's done, in green, failed, in red and wider, or while it hasn't run, in gray. Its
 * colour is the scheme's, from the theme, or the light scheme's, which is 3:1 on both canvases,
 * under a provider that sets none
 */
export function wireLook(state: WireState) {
  return {
    animated: state === 'queued' || state === 'running',
    style: {
      strokeWidth: state === 'failed' ? 3 : 2,
      stroke: `var(${wireColorVariable(state)}, ${WIRE_COLORS.light[state]})`,
    },
  };
}
