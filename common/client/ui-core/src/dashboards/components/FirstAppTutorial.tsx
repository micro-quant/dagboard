// The first-app tutorial on the dagboard's page. On the user's first new, empty dagboard it
// offers "Build your first app in 2 minutes?" beside the +, and once started, it shows its steps
// (first-app.ts) one tooltip at a time, beside the control to use, and moves on once the user has
// done the step, not on Next. Each step has Back, Skip step and End tutorial, and the first offers
// the assistant instead, which ends it. It follows the dagboard to where it's saved, and ends there
// with what to do next. It's remembered in `seenTips`, as the first-use tips' sets are, and "Don't
// show tips" turns it off, but Learn more's "Tutorial: build your first app" starts it again on a new
// dagboard. While it shows, the first-use tips and the first brick's callout wait. Its end
// says the prices were made up, and names a feed of real ones.
// Its parts are in first-app/: when it's offered (useFirstAppOffer), which step shows
// (useFirstAppProgress and useTryStep), and its views, which each show in a GuidePopover.
import { memo } from 'react';

import { hintToShow, partOf } from '../../core/tips/first-app.ts';
import { FirstAppEnd } from './first-app/FirstAppEnd.tsx';
import { FirstAppOffer } from './first-app/FirstAppOffer.tsx';
import { FirstAppStepTooltip } from './first-app/FirstAppStepTooltip.tsx';
import { useFirstAppOffer } from './first-app/useFirstAppOffer.ts';
import { useFirstAppProgress } from './first-app/useFirstAppProgress.ts';
import { useTryStep } from './first-app/useTryStep.ts';

/**
 * The tutorial on its dagboard: offered on a new, empty one once the user settings say the user
 * hasn't seen it and the tips aren't off, or at once on a new one as Learn more asks.
 */
function FirstAppTutorial({ viewOnly }: { viewOnly: boolean }) {
  const onThisDagboard = useFirstAppOffer(viewOnly);
  return onThisDagboard ? <FirstAppGuide /> : null;
}

export default memo(FirstAppTutorial);

/** The offer, the step to show, or the end */
function FirstAppGuide() {
  const { status, state, index, step, next, shown, dialog, editionHints } =
    useFirstAppProgress();
  useTryStep(status === 'running' && step?.id === 'try');

  if (status === 'offered') {
    return <FirstAppOffer />;
  }
  if (status === 'done') {
    return <FirstAppEnd />;
  }
  if (!step) {
    return null;
  }
  const hint = hintToShow(
    step,
    state,
    (anchor) => shown.includes(anchor),
    editionHints
  );
  return (
    <FirstAppStepTooltip
      index={index}
      anchor={hint?.anchor}
      text={hint?.text}
      option={hint?.option}
      fill={hint?.fill}
      part={hint && partOf(step, hint)}
      next={index < next ? next : undefined}
      dialog={dialog}
    />
  );
}
