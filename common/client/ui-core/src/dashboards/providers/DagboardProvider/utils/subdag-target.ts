import type {
  DashboardSettings,
  ErrorOrNamedVariableWithValues,
} from "@microquant/model/dashboards/types/DashboardWrapper";
import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";

// A brick picks the sub-dagboard to show with an output named `_target`, whose value names the
// sub-dagboard that the dagboard's selector for that brick opens

/** The value of the `_target` output among `values`, if they have one */
export function targetOf(
  values: readonly NamedVariable[] | undefined,
): string | undefined {
  return values?.find((v) => v.name === "_target")?.value as string | undefined;
}

/**
 * The index of the sub-dagboard selector whose brick's `_target`, in `runResults`, is `target`,
 * or -1 when none's is.
 */
export function selectedSubdagIndex(
  selectors: DashboardSettings["subdagboardSelector"],
  runResults: Record<number, ErrorOrNamedVariableWithValues>,
  target: string | undefined,
): number {
  return selectors.findIndex(
    (selector) => targetOf(runResults[selector.id!]?.values) === target,
  );
}
