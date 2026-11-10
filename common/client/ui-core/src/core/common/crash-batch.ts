import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
} from 'react';

/**
 * How long crashes are gathered before they're said, so that the parts that share a broken input,
 * which crash together, are said in one message.
 */
export const CRASH_WINDOW_MS = 500;

/**
 * The crashes of the parts of a page that draw on their own, such as a dagboard's widgets,
 * gathered for a screen reader to say: each part is said once while it stays crashed, the parts
 * that crash within the window of one another are said together, and nothing is said while the
 * batch is held, as while a run is on, so that the run's own status is said first.
 *
 * A part is crashed from its first crash until it draws without one for a whole window: an error
 * boundary that resets on each render tries its part again, and a part that draws and then throws
 * from an effect crashes again within the same window, so neither is said again.
 */
export class CrashBatch {
  // The parts that are crashed now, by id
  private readonly down = new Set<string>();
  // The crashed parts not yet said, by id, with their labels, in the order they crashed
  private readonly pending = new Map<string, string>();
  // The parts that drew without a crash, until the window confirms it
  private readonly recovering = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private held = false;

  private readonly say: (labels: string[]) => void;
  private readonly windowMs: number;

  constructor(say: (labels: string[]) => void, windowMs = CRASH_WINDOW_MS) {
    this.say = say;
    this.windowMs = windowMs;
  }

  /** Part `id`, labelled `label`, crashed. */
  crash(id: string, label: string) {
    this.stopRecovering(id);
    if (this.down.has(id)) return;
    this.down.add(id);
    this.pending.set(id, label);
    this.schedule();
  }

  /** Part `id` drew without a crash. */
  recover(id: string) {
    if (!this.down.has(id) || this.recovering.has(id)) return;
    this.recovering.set(
      id,
      setTimeout(() => {
        this.recovering.delete(id);
        this.down.delete(id);
        this.pending.delete(id);
      }, this.windowMs)
    );
  }

  /** Part `id` is gone from the page, so its crash isn't said. */
  forget(id: string) {
    this.stopRecovering(id);
    this.down.delete(id);
    this.pending.delete(id);
  }

  /** Holds the crashes back while `held`, and says them a window after it ends. */
  hold(held: boolean) {
    this.held = held;
    if (!held && this.pending.size > 0) this.schedule();
  }

  /** Stops its timers, as its page goes. */
  dispose() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const timer of this.recovering.values()) clearTimeout(timer);
    this.recovering.clear();
    this.down.clear();
    this.pending.clear();
  }

  private stopRecovering(id: string) {
    const timer = this.recovering.get(id);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.recovering.delete(id);
  }

  private schedule() {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.flush();
    }, this.windowMs);
  }

  private flush() {
    if (this.held || this.pending.size === 0) return;
    const labels = [...this.pending.values()];
    this.pending.clear();
    this.say(labels);
  }
}

/** The batch that the error boundaries below a `CrashStatus` report their crashes to. */
export const CrashBatchContext = createContext<CrashBatch | null>(null);

/**
 * What an error boundary calls, for the part labelled `label`, to have its crash said: `crashed`
 * as it catches an error, and `recovered` as it draws its part without one. Outside a
 * `CrashStatus` they do nothing.
 */
export function useCrashReport(label: string): {
  crashed: () => void;
  recovered: () => void;
} {
  const batch = useContext(CrashBatchContext);
  const id = useId();
  useEffect(() => () => batch?.forget(id), [batch, id]);
  const crashed = useCallback(
    () => batch?.crash(id, label),
    [batch, id, label]
  );
  const recovered = useCallback(() => batch?.recover(id), [batch, id]);
  return useMemo(() => ({ crashed, recovered }), [crashed, recovered]);
}
