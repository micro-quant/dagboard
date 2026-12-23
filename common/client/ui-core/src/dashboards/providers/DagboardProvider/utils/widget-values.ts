import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import { inputDefaults } from "@microquant/model/dashboards/utils/wrapped-dashboard-utils";

export { inputDefaults };

/**
 * A widget's values once its outputs became `outputs`, as when its type is switched: each value
 * whose output stays with the same type, and for an Input Brick the defaults of its other outputs.
 * Returns `values` itself when every value stays.
 */
export function valuesForOutputs(
  values: NamedVariable[] | undefined,
  outputs: readonly NamedVariable[],
  isInput: boolean,
): NamedVariable[] | undefined {
  const stays = (value: NamedVariable) =>
    outputs.some(
      (output) =>
        output.name === value.name &&
        output.type === value.type &&
        output.container === value.container,
    );
  const kept = (values ?? []).filter(stays);
  const added = isInput
    ? inputDefaults(
        outputs.filter(
          (output) => !kept.some(({ name }) => name === output.name),
        ),
      )
    : [];
  if (
    values !== undefined &&
    kept.length === values.length &&
    added.length === 0
  ) {
    return values;
  }
  return values === undefined && added.length === 0
    ? undefined
    : [...kept, ...added];
}
