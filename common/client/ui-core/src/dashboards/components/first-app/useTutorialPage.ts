import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { useEffect, useState } from 'react';

import { DIALOG, findAnchor } from '../../../core/tips/anchors.ts';
import { FIRST_APP_STEPS } from '../../../core/tips/first-app.ts';
import type { EditionTips } from '../../../core/tips/tip-sets.ts';
import { POLL_MS } from '../../../core/tips/useTipPlacement.ts';

interface TutorialPage {
  /** The type of the new node whose editor is open */
  editing?: NodeType['type'];
  /** The anchors on screen, but in a dialog only while one's open */
  shown: string[];
  /** Whether a dialog is open, such as the brick picker or an editor */
  dialog: boolean;
}

/** The anchors that the steps' hints and the edition's point at, each once */
export const tutorialAnchors = (editionTips: EditionTips | undefined): string[] => [
  ...new Set(
    [
      ...FIRST_APP_STEPS.flatMap(({ hints }) => hints),
      ...Object.values(editionTips?.firstApp ?? {}).flat(),
    ].map(({ anchor }) => anchor)
  ),
];

/** What the steps read of the page, which the tutorial looks at as the tips do, every POLL_MS */
export function useTutorialPage(anchors: string[]): TutorialPage {
  const [page, setPage] = useState<TutorialPage>(() => readPage(anchors));
  useEffect(() => {
    const look = () =>
      setPage((previous) => {
        const next = readPage(anchors);
        return previous.editing === next.editing &&
          previous.dialog === next.dialog &&
          previous.shown.join() === next.shown.join()
          ? previous
          : next;
      });
    look();
    const timer = setInterval(look, POLL_MS);
    return () => clearInterval(timer);
  }, [anchors]);
  return page;
}

function readPage(anchors: string[]): TutorialPage {
  const editor = document.querySelector<HTMLElement>(
    '[data-tour="node-editor"][data-node-new]'
  );
  const dialog = document.querySelector(DIALOG) !== null;
  return {
    editing: editor?.dataset.nodeType as NodeType['type'] | undefined,
    shown: anchors.filter((anchor) => {
      const element = findAnchor(anchor);
      return element !== null && (!dialog || element.closest(DIALOG) !== null);
    }),
    dialog,
  };
}
