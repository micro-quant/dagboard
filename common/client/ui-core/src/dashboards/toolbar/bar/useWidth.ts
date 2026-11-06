import { useCallback, useRef, useState } from 'react';

/** An element's width, as it changes, once the ref is on it: 0 until it's measured. */
export function useWidth() {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | undefined>(undefined);
  const ref = useCallback((element: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = undefined;
    if (element === null || typeof ResizeObserver !== 'function') {
      return;
    }
    observer.current = new ResizeObserver(([entry]) =>
      setWidth(entry?.contentRect.width ?? 0)
    );
    observer.current.observe(element);
  }, []);
  return [ref, width] as const;
}
