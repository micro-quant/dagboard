import type { DAGJson } from "@microquant/contracts/shared/dag";
import type { NamedValueJson } from "@microquant/contracts/shared/wire_types";
import { describe, expect, test } from "vitest";

import {
  ERROR_CODE_UNREADABLE_RESULT,
  nodeResultsConverter,
} from "./computeDag.ts";

// A brick with a string input from an arc, and one whose default is None, which the DAG ui-core
// builds leaves out
const DAG: DAGJson = {
  nodes: {
    6: {
      function: {
        functionId: "_root.lib/examples/pms.get_daily_pnl",
        inputs: [{ name: "fund", spec: { dataType: { scalar: "STRING" } } }],
        outputs: [{ name: "", spec: { dataType: { scalar: "STRING" } } }],
      },
    },
  },
  arcs: [],
};

describe("a node's results", () => {
  test("convert the inputs the DAG gives no spec for, such as a default of None", () => {
    const { values, results } = nodeResultsConverter(DAG)({
      id: 6,
      inputs: {
        items: [
          { name: "fund", value: { scalar: { string: "AlphaFund" } } },
          { name: "strategy", value: { none: {} } },
        ],
      },
      results: { items: [{ name: "", value: { scalar: { string: "ok" } } }] },
    });
    expect(values.values).toEqual([
      { name: "fund", container: "scalar", type: "str", value: "AlphaFund" },
      { name: "strategy", container: "scalar", type: "unknown", value: null },
    ]);
    expect(results.values).toEqual([
      { name: "", container: "scalar", type: "str", value: "ok" },
    ]);
  });

  test("fail alone when a value can't be read, so the run's other nodes get theirs", () => {
    const convert = nodeResultsConverter(DAG);
    const { results } = convert({
      id: 6,
      results: {
        items: [
          { name: "", value: { scalar: {} } },
          { name: "n", value: { scalar: { string: "ok" } } },
        ],
      },
    });
    expect(results.error?.code).toBe(ERROR_CODE_UNREADABLE_RESULT);
    expect(results.error?.msg).toMatch(
      /^The results can't be shown: Unable to convert result/,
    );
    expect(results.values).toEqual([
      { name: "n", container: "scalar", type: "str", value: "ok" },
    ]);
    // the next node converts as before
    expect(
      convert({
        id: 6,
        results: { items: [{ name: "", value: { scalar: { string: "ok" } } }] },
      }).results,
    ).toEqual({
      error: undefined,
      logs: undefined,
      values: [{ name: "", container: "scalar", type: "str", value: "ok" }],
    });
    // the node's own error comes first
    const failed = convert({
      id: 6,
      error: { code: "FAILED", message: "ValueError: no" },
      results: { items: [{ name: "", value: {} }] },
    });
    expect(failed.results.error?.msg).toBe("ValueError: no");
  });

  // A TypedDict brick with a string and a dict output, which only its own spec can read
  const TYPED: DAGJson = {
    nodes: {
      7: {
        function: {
          functionId: "_root.lib/examples/pms.weights",
          inputs: [],
          outputs: [
            { name: "label", spec: { dataType: { scalar: "STRING" } } },
            {
              name: "weights",
              spec: {
                dataType: { multimap: { container: "MAP", values: "FLOAT" } },
              },
            },
            { name: "note", spec: { dataType: { scalar: "STRING" } } },
          ],
        },
      },
    },
    arcs: [],
  };
  const label = { name: "label", value: { scalar: { string: "ok" } } };
  const weights = {
    name: "weights",
    value: { multimap: { floats: { items: [{ name: "AAPL", value: 0.5 }] } } },
  };
  const note = { name: "note", value: { scalar: { string: "n" } } };
  const typed = (items: NamedValueJson[]) =>
    nodeResultsConverter(TYPED)({ id: 7, results: { items } }).results;
  const converted = {
    label: { name: "label", container: "scalar", type: "str", value: "ok" },
    note: { name: "note", container: "scalar", type: "str", value: "n" },
  };

  test("match the outputs by name, in any order and with one left out", () => {
    const inOrder = typed([label, weights, note]);
    expect(inOrder.error).toBeUndefined();
    const weightsValue = inOrder.values?.[1];
    expect(weightsValue?.name).toBe("weights");
    expect(weightsValue?.container).toBe("scalarmap");

    const swapped = typed([weights, note, label]);
    expect(swapped.error).toBeUndefined();
    expect(swapped.values).toEqual([
      weightsValue,
      converted.note,
      converted.label,
    ]);

    const missing = typed([weights, note]);
    expect(missing.error).toBeUndefined();
    expect(missing.values).toEqual([weightsValue, converted.note]);
  });

  test("take the spec at its position for an item no output names, unless another item has it", () => {
    // a single output the DAG names '' and the result names otherwise
    const single = nodeResultsConverter(DAG)({
      id: 6,
      results: {
        items: [{ name: "value", value: { scalar: { string: "ok" } } }],
      },
    }).results;
    expect(single.values).toEqual([
      { name: "value", container: "scalar", type: "str", value: "ok" },
    ]);
    // an extra key before the dict doesn't take the dict's spec from it
    const extra = typed([
      label,
      { name: "x", value: { scalar: { string: "x" } } },
      weights,
    ]);
    expect(extra.error).toBeUndefined();
    expect(extra.values?.map((v) => v.name)).toEqual(["label", "x", "weights"]);
    expect(extra.values?.[2]?.container).toBe("scalarmap");
  });
});
