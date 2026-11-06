import type { RefObject } from 'react';

interface ChartImageProps {
  /** The element Lightweight Charts draws in. */
  element: RefObject<HTMLDivElement | null>;
  /** What a screen reader says of the chart. */
  description: string;
}

/**
 * The element the chart draws in, as one image to a screen reader, named by its description:
 * Lightweight Charts lays its canvases out in a table, which would read as an empty one.
 */
export function ChartImage({ element, description }: ChartImageProps) {
  return (
    <div role="img" aria-label={description} style={{ height: '100%', width: '100%' }}>
      <div ref={element} aria-hidden="true" style={{ height: '100%', width: '100%' }} />
    </div>
  );
}
