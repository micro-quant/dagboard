import type { DagboardRef } from "@microquant/api-core";
import { toDag } from "@microquant/model/dashboards/utils/converters/dag.converter";
import { getMockMMDashboardWrapper } from "@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/market-movers/getMockMMDashboardWrapper";
import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import { describe, expect, test, vi } from "vitest";

import { fakeBackend } from "../../../../core/backend/fake-backend.ts";
import { fakeComputeStream } from "../../../../core/backend/fake-compute-stream.ts";
import { defaultWidgetRegistry } from "../../../widgets/widgetRegistry.ts";
import { createDagboardStore } from "../store/dagboard-store.ts";
import type { LiveInputs, LiveResults, LiveUpdate } from "./live-results.ts";
import { watchLive } from "./live-watch.ts";

const MM: DagboardRef = { org: "acme", bucket: "team", id: "market-movers" };
const TICKERS: NamedVariable[] = [
  { name: "", container: "array", type: "str", value: ["AAPL"] },
];

/** The Market Movers dagboard, opened with every node's results. */
async function openedStore() {
  const { computeStream, calls } = fakeComputeStream();
  const store = createDagboardStore(
    getMockMMDashboardWrapper("Market Movers"),
    defaultWidgetRegistry,
    vi.fn(async () => undefined),
    true,
    false,
    [],
    vi.fn() as unknown as Parameters<typeof createDagboardStore>[6],
    fakeBackend({ dagCompute: { computeStream } }).dagCompute,
  );
  const { nodesById, edges } = store.getState();
  const dag = toDag(nodesById, edges);
  const opened = store.getState().computeFirstValues(dag, {});
  calls[0]!.send(
    ...Object.keys(dag.nodes!).map((id) => ({ results: { id: parseInt(id) } })),
  );
  calls[0]!.end();
  await opened;
  return store;
}

/** A live dagboard whose updates the test pushes, and that records what the view sent it. */
function fakeLive(nodes: readonly number[] = [12]) {
  const queue: LiveUpdate[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  let failure: Error | undefined;
  const watched: {
    dagboard: DagboardRef;
    inputs: LiveInputs;
    version?: string;
  }[] = [];
  const inputs: LiveInputs[] = [];
  const signals: AbortSignal[] = [];
  const live: LiveResults = {
    liveNodes: vi.fn(async () => nodes),
    watch: (dagboard, request, signal) => {
      watched.push({ dagboard, ...request });
      signals.push(signal);
      signal.addEventListener("abort", () => wake?.());
      return {
        updates: (async function* () {
          for (;;) {
            while (queue.length > 0) yield queue.shift()!;
            if (failure) throw failure;
            if (ended || signal.aborted) return;
            await new Promise<void>((resolve) => (wake = resolve));
          }
        })(),
        setInputs: vi.fn(async (next: LiveInputs) => {
          inputs.push(next);
        }),
      };
    },
  };
  return {
    live,
    watched,
    inputs,
    signals,
    push: (...updates: LiveUpdate[]) => {
      queue.push(...updates);
      wake?.();
    },
    end: () => {
      ended = true;
      wake?.();
    },
    fail: (e: Error) => {
      failure = e;
      wake?.();
    },
  };
}

const price = (value: number) => ({
  items: [{ name: "price", value: { scalar: { float: value } } }],
});

describe("watching a live dagboard", () => {
  test("shows each pushed node's results, and the watch's state", async () => {
    const store = await openedStore();
    const fake = fakeLive();
    const controller = new AbortController();
    const watching = watchLive(store, fake.live, MM, "v1", controller.signal);
    await vi.waitFor(() => expect(fake.watched).toHaveLength(1));
    expect(fake.watched[0]!.dagboard).toEqual(MM);
    expect(fake.watched[0]!.version).toBe("v1");

    fake.push({ state: "live" }, { result: { id: 24, results: price(1.5) } });
    await vi.waitFor(() =>
      expect(store.getState().resultsByNodeId[24]?.values).toEqual([
        expect.objectContaining({ name: "price", value: 1.5 }),
      ]),
    );
    expect(store.getState().live).toEqual({ state: "live", nodes: [12] });
    expect(store.getState().nodeRunAt[24]).toBeGreaterThan(0);

    fake.push({ state: "paused", message: "A source is down" });
    await vi.waitFor(() =>
      expect(store.getState().live).toEqual({
        state: "paused",
        message: "A source is down",
        nodes: [12],
      }),
    );
    controller.abort();
    await watching;
  });

  test("passes the viewer's input changes on", async () => {
    const store = await openedStore();
    const fake = fakeLive();
    const controller = new AbortController();
    const watching = watchLive(
      store,
      fake.live,
      MM,
      undefined,
      controller.signal,
    );
    await vi.waitFor(() => expect(fake.watched).toHaveLength(1));
    store.getState().updateInputWidgetValue(1, TICKERS);
    await vi.waitFor(() => expect(fake.inputs).toHaveLength(1));
    expect(JSON.stringify(fake.inputs[0]!["1"])).toContain("AAPL");
    controller.abort();
    await watching;
  });

  test("watches nothing when the edition says the dagboard isn't live", async () => {
    const store = await openedStore();
    const fake = fakeLive([]);
    await watchLive(
      store,
      fake.live,
      MM,
      undefined,
      new AbortController().signal,
    );
    expect(fake.watched).toHaveLength(0);
    expect(store.getState().live).toBeNull();
  });

  test("marks the watch stopped when it fails", async () => {
    const store = await openedStore();
    const fake = fakeLive();
    const watching = watchLive(
      store,
      fake.live,
      MM,
      undefined,
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(fake.watched).toHaveLength(1));
    fake.fail(new Error("No access to this dagboard"));
    await watching;
    expect(store.getState().live).toEqual({
      state: "stopped",
      message: "No access to this dagboard",
      nodes: [12],
    });
  });

  test("ignores a result for a node the dagboard has no longer", async () => {
    const store = await openedStore();
    const fake = fakeLive();
    const before = store.getState().resultsByNodeId;
    const watching = watchLive(
      store,
      fake.live,
      MM,
      undefined,
      new AbortController().signal,
    );
    await vi.waitFor(() => expect(fake.watched).toHaveLength(1));
    fake.push({ result: { id: 9999, results: price(2) } });
    fake.end();
    await watching;
    expect(store.getState().resultsByNodeId).toBe(before);
  });

  test("stops passing inputs on once the watch ends", async () => {
    const store = await openedStore();
    const fake = fakeLive();
    const controller = new AbortController();
    const watching = watchLive(
      store,
      fake.live,
      MM,
      undefined,
      controller.signal,
    );
    await vi.waitFor(() => expect(fake.watched).toHaveLength(1));
    controller.abort();
    await watching;
    expect(fake.signals[0]!.aborted).toBe(true);
    store.getState().updateInputWidgetValue(1, TICKERS);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.inputs).toHaveLength(0);
  });
});
