import type { GridStack } from 'gridstack';
import { useEffect, useRef, type RefObject } from 'react';

import { startEdgeScroll } from './edge-scroll.ts';

/**
 * Scrolls the dagboard while a widget drags or resizes near its top or bottom edge: from
 * `startScrolling` until `stopScrolling`, or until the grid unmounts
 */
export function useEdgeScroll(gridRef: RefObject<GridStack | null>) {
  const stopEdgeScrollRef = useRef<() => void>(undefined);
  const stopScrolling = () => {
    stopEdgeScrollRef.current?.();
    stopEdgeScrollRef.current = undefined;
  };
  const startScrolling = () => {
    stopScrolling();
    if (gridRef.current) {
      stopEdgeScrollRef.current = startEdgeScroll(gridRef.current.el);
    }
  };
  useEffect(
    () => () => {
      stopEdgeScrollRef.current?.();
    },
    []
  );
  return { startScrolling, stopScrolling };
}
