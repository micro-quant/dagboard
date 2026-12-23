import type { DagCompute } from "@microquant/api-core";
import type {
  DAGJson,
  NamedOutputSpecJson,
  NodeResultsJson,
  OutputSpecJson,
} from "@microquant/contracts/shared/dag";
import type { ValueMapJson } from "@microquant/contracts/shared/wire_types";
import { t } from "@microquant/model/core/i18n/locale";
import type {
  ErrorOrNamedVariableWithValues,
  ErrorValue,
} from "@microquant/model/dashboards/types/DashboardWrapper";
import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import { fromWireTypesError } from "@microquant/model/dashboards/utils/converters/error-converter";
import { fromWireTypesNamedValue } from "@microquant/model/dashboards/utils/converters/wire-types-named-value-converter";
import { outputFinder } from "@microquant/model/dashboards/utils/output-finder";

/** A node's inputs (`values`) and outputs (`results`), as the dagboard keeps them */
export interface ConvertedNodeResults {
  values: ErrorOrNamedVariableWithValues;
  results: ErrorOrNamedVariableWithValues;
}

export async function computeDagResults(
  dagCompute: DagCompute,
  dag: DAGJson,
  outputFixtures: Record<string, ValueMapJson>,
): Promise<{
  valuesByNodeId: Record<number, ErrorOrNamedVariableWithValues>;
  resultsByNodeId: Record<number, ErrorOrNamedVariableWithValues>;
}> {
  return dagCompute.compute({ dag, outputFixtures }).then((results) => {
    const convert = nodeResultsConverter(dag);
    const valuesByNodeId: Record<number, ErrorOrNamedVariableWithValues> = {};
    const resultsByNodeId: Record<number, ErrorOrNamedVariableWithValues> = {};
    (results.results || []).forEach((result) => {
      const { values, results } = convert(result);
      valuesByNodeId[result.id!] = values;
      resultsByNodeId[result.id!] = results;
    });
    return { valuesByNodeId, resultsByNodeId };
  });
}

/** Converts the results of the DAG's nodes, with the slot types the DAG gives them */
export function nodeResultsConverter(
  dag: DAGJson,
): (result: NodeResultsJson) => ConvertedNodeResults {
  const inputSpecsByNodeId = Object.entries(dag?.nodes || {}).reduce(
    (m: Record<number, Record<string, OutputSpecJson>>, [k, v]) => {
      const nodeId = parseInt(k);

      if (v.function !== undefined) {
        m[nodeId] = (v.function.inputs || []).reduce(
          (m: Record<string, OutputSpecJson>, o) => {
            m[o.name!] = o.spec!;
            return m;
          },
          {},
        );
      }

      if (v.widget !== undefined) {
        m[nodeId] = (v.widget.inputs || []).reduce(
          (m: Record<string, OutputSpecJson>, o) => {
            m[o.name!] = o.spec!;
            return m;
          },
          {},
        );
      }

      return m;
    },
    {},
  );

  const outputSpecsByNodeId = Object.entries(dag?.nodes || {}).reduce(
    (m: Record<number, NamedOutputSpecJson[]>, [k, v]) => {
      const nodeId = parseInt(k);

      if (v.function !== undefined) {
        m[nodeId] = v.function.outputs || [];
      }

      if (v.widget !== undefined) {
        m[nodeId] = v.widget.outputs || [];
      }

      return m;
    },
    {},
  );

  return (result) => {
    const error = fromWireTypesError(result.error);
    const inputSpecs = inputSpecsByNodeId[result.id!] ?? {};
    const outputOf = outputFinder(
      outputSpecsByNodeId[result.id!] ?? [],
      result.results?.items || [],
    );
    const inputs = convertValues(
      (result.inputs?.items || []).map(
        (item) => () =>
          // A brick's input the DAG leaves out, such as one whose default is None, which the DAG
          // ui-core builds drops, comes back with the value the brick took, without a spec
          fromWireTypesNamedValue(item, inputSpecs[item.name!]?.dataType || {}),
      ),
    );
    const outputs = convertValues(
      (result.results?.items || []).map(
        (item, i) => () =>
          fromWireTypesNamedValue(
            item,
            // TODO: this should not be optional - but Navigable Dagboards don't have specs for values other than _target.  This needs to be fixed on a non-Friday
            outputOf(item.name, i)?.spec?.dataType || {},
          ),
      ),
    );

    return {
      values: { error: error ?? inputs.error, values: inputs.values },
      results: {
        error: error ?? outputs.error,
        logs: result.logs,
        values: outputs.values,
      },
    };
  };
}

/** The error code of a node whose value the app can't read */
export const ERROR_CODE_UNREADABLE_RESULT = "UNREADABLE_RESULT";

/**
 * The values that convert, and an error that says why for the first that doesn't, so that one
 * value the app can't read fails its node alone, and the run's other nodes still get theirs.
 *
 */
function convertValues(converts: (() => NamedVariable)[]): {
  values: NamedVariable[];
  error?: ErrorValue;
} {
  const values: NamedVariable[] = [];
  let error: ErrorValue | undefined;
  for (const convert of converts) {
    try {
      values.push(convert());
    } catch (e) {
      console.error("A node's value can't be read", e);
      error ??= {
        code: ERROR_CODE_UNREADABLE_RESULT,
        msg: t("The results can't be shown: {reason}", {
          reason: e instanceof Error ? e.message : String(e),
        }),
      };
    }
  }
  return error === undefined ? { values } : { values, error };
}
