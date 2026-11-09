// The view's own moves to a viewport over a while, one frame at a time, eased as d3's
// transitions are.
import type { Viewport } from '../geometry.ts';

/** Eased in and out, as d3's transitions are: `t` from 0 to 1, to how far along the move is */
function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * Moves from `from` to `target` over `duration` milliseconds, calling `go` with each frame's
 * viewport. `animation` holds the next frame's request while the move runs, so that cancelling it
 * stops the move, and nothing once it ends.
 */
export function animateViewport(
  animation: { current: number | undefined },
  from: Viewport,
  target: Viewport,
  duration: number,
  go: (to: Viewport) => void
): void {
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = easeInOut(t);
    go({
      x: from.x + (target.x - from.x) * eased,
      y: from.y + (target.y - from.y) * eased,
      zoom: from.zoom + (target.zoom - from.zoom) * eased,
    });
    animation.current = t < 1 ? requestAnimationFrame(step) : undefined;
  };
  animation.current = requestAnimationFrame(step);
}
