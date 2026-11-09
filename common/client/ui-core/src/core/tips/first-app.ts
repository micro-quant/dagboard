// The first-app tutorial's content: seven steps that build a small app, a made-up price
// series, its moving average and a chart of both, whose texts say the prices are made up, from library bricks that both editions carry.
// Each step says from the dagboard as it is whether it's done, so a step done before it's asked
// counts, and undoing one, such as deleting its brick, goes back to it. A step's hints are its
// parts, the furthest on first: it points at the first that applies whose anchor is on screen, the
// `data-tour` of the control to use, and waits while there's none, as the first-use tips skip.
// The tooltip counts the part it shows among them, besides the step. An edition puts its own hints before a step's through its shell slots (`EditionTips`).
import { FIRST_APP_STEPS, TURN_EDIT_ON } from './first-app/steps.ts';
import type {
  FirstAppHint,
  FirstAppState,
  FirstAppStep,
  FirstAppStepId,
} from './first-app/types.ts';

export {
  AVERAGE_BRICK,
  INPUT_LABEL,
  PRICES_BRICK,
  REAL_PRICES_BRICK,
} from './first-app/bricks.ts';
export { FIRST_APP_STEPS } from './first-app/steps.ts';
export type {
  FirstAppHint,
  FirstAppState,
  FirstAppStepId,
} from './first-app/types.ts';

/** Its id in the user settings' `seenTips`, beside the first-use tips' sets */
export const FIRST_APP = 'first-app';

/**
 * The step to show: the first not done and not skipped, or -1 once there's none, or `back`, the
 * step the user went back to, while it's before that one.
 */
export function stepToShow(
  state: FirstAppState,
  skipped: readonly FirstAppStepId[] = [],
  back?: number
): number {
  const next = FIRST_APP_STEPS.findIndex(
    (step) => !skipped.includes(step.id) && !step.done(state)
  );
  return back !== undefined && next !== -1 && back < next ? back : next;
}

/**
 * The hint to show for the step: of the edition's, then its own, the first that applies whose
 * anchor `shows`, or undefined while none does.
 */
export function hintToShow(
  step: FirstAppStep,
  state: FirstAppState,
  shows: (anchor: string) => boolean,
  editionHints: Partial<Record<FirstAppStepId, FirstAppHint[]>> = {}
): FirstAppHint | undefined {
  return [...(editionHints[step.id] ?? []), ...step.hints].find(
    (hint) => (hint.when?.(state) ?? true) && shows(hint.anchor)
  );
}

/** Whether the hint is a part of its step, rather than one that only says to turn Edit on or off */
const isPart = (hint: FirstAppHint) => hint.anchor !== TURN_EDIT_ON.anchor;

/**
 * Which of its step's parts the hint shown is, from the first to do, of how many: a hint that only
 * says to turn Edit on or off counts as the part after it, and an edition's as the part it stands
 * for, by its anchor. Undefined for a step of one part, or a hint that stands for none.
 */
export function partOf(
  step: FirstAppStep,
  hint: FirstAppHint
): { part: number; parts: number } | undefined {
  const parts = step.hints.filter(isPart).length;
  const own = step.hints.indexOf(hint);
  const at =
    own !== -1
      ? own
      : step.hints.findIndex((each) => isPart(each) && each.anchor === hint.anchor);
  if (parts < 2 || at === -1) return undefined;
  const after = step.hints.slice(at + 1).filter(isPart).length;
  return { part: Math.min(parts, after + 1), parts };
}
