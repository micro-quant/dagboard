import { toDag } from "@microquant/model/dashboards/utils/converters/dag.converter";
import { getMockMMDashboardWrapper } from "@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/market-movers/getMockMMDashboardWrapper";
import type { NamedVariable } from "@microquant/model/dashboards/types/LatestWidgetConfig";
import { cloneDeep } from "lodash-es";
import { describe, expect, test, vi } from "vitest";

import { fakeBackend } from "../../../../core/backend/fake-backend.ts";
import { fakeComputeStream } from "../../../../core/backend/fake-compute-stream.ts";
import { defaultWidgetRegistry } from "../../../widgets/widgetRegistry.ts";
import { createDagboardStore } from "../store/dagboard-store.ts";
import { countRunAfterEdit } from "./edit-runs.ts";

const TICKERS: NamedVariable[] = [
  { name: "", container: "array", type: "str", value: ["AAPL"] },
];

/** The Market Movers dagboard, opened with every node's results, which says each run after an edit. */
async function openedStore() {
  const { computeStream, calls } = fakeComputeStream();
  const ranAfterEdit = vi.fn();
  const store = createDagboardStore(
    getMockMMDashboardWrapper("Market Movers"),
    defaultWidgetRegistry,
    vi.fn(async () => undefined),
    true,
    false,
    [],
    vi.fn() as unknown as Parameters<typeof createDagboardStore>[6],
    fakeBackend({ dagCompute: { computeStream } }).dagCompute,
    undefined,
    false,
    undefined,
    undefined,
    ranAfterEdit,
  );
  const { nodesById, edges } = store.getState();
  const dag = toDag(nodesById, edges);
  const opened = store.getState().computeFirstValues(dag, {});
  calls[0]!.send(
    ...Object.keys(dag.nodes!).map((id) => ({ results: { id: parseInt(id) } })),
  );
  calls[0]!.end();
  await opened;
  return { store, calls, ranAfterEdit };
}

/** Ends the run `call` streams, and waits for the dagboard to be idle. */
async function ended(
  store: Awaited<ReturnType<typeof openedStore>>["store"],
  call: { end: () => void } | undefined,
) {
  call!.end();
  await store.getState().whenIdle();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("a run after an edit", () => {
  test("isn't the first run, nor a refresh with nothing changed", async () => {
    const { store, calls, ranAfterEdit } = await openedStore();
    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await ended(store, calls[1]);
    expect(ranAfterEdit).not.toHaveBeenCalled();
  });

  test("is an input change's run, once it ends", async () => {
    const { store, calls, ranAfterEdit } = await openedStore();
    store.getState().updateInputWidgetValue(1, TICKERS);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(ranAfterEdit).not.toHaveBeenCalled();
    await ended(store, calls[1]);
    expect(ranAfterEdit).toHaveBeenCalledTimes(1);

    // A refresh after it changed nothing more
    store.getState().forceDagRecompute();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    await ended(store, calls[2]);
    expect(ranAfterEdit).toHaveBeenCalledTimes(1);
  });

  test("is the run of a save that computes a brick added since", async () => {
    const { store, calls, ranAfterEdit } = await openedStore();
    const added = store
      .getState()
      .createNewNode(cloneDeep(store.getState().nodesById[24]!));
    const saved = store.getState().saveDashboard("mm", {});
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.send({ results: { id: added } });
    calls[1]!.end();
    await saved;
    expect(ranAfterEdit).toHaveBeenCalledTimes(1);

    // A save with nothing to compute runs nothing
    await store.getState().saveDashboard("mm", {});
    expect(calls).toHaveLength(2);
    expect(ranAfterEdit).toHaveBeenCalledTimes(1);
  });

  test("is Preview's run after edits, and not with none", async () => {
    const { store, calls, ranAfterEdit } = await openedStore();
    store.getState().previewChanges();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await ended(store, calls[1]);
    expect(ranAfterEdit).not.toHaveBeenCalled();

    // The change count that edit mode keeps
    store.setState((state) => {
      state.changeCount = 1;
    });
    store.getState().previewChanges();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    await ended(store, calls[2]);
    expect(ranAfterEdit).toHaveBeenCalledTimes(1);
  });

  test("isn't a locked dagboard's, which runs nothing", async () => {
    const ranAfterEdit = vi.fn();
    const store = createDagboardStore(
      getMockMMDashboardWrapper("Market Movers"),
      defaultWidgetRegistry,
      vi.fn(),
      true,
      false,
      [],
      vi.fn() as unknown as Parameters<typeof createDagboardStore>[6],
      fakeBackend().dagCompute,
      undefined,
      true,
      undefined,
      undefined,
      ranAfterEdit,
    );
    store.getState().updateInputWidgetValue(1, TICKERS);
    await store.getState().whenIdle();
    expect(ranAfterEdit).not.toHaveBeenCalled();
  });
});

describe("countRunAfterEdit", () => {
  test("counts each dagboard once while the page is open, naming none", () => {
    const track = vi.fn();
    countRunAfterEdit("_root/_private/counted-once", track);
    countRunAfterEdit("_root/_private/counted-once", track);
    countRunAfterEdit("_root/_private/another", track);
    expect(track).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenNthCalledWith(1, "Dagboard rerun after edit", {});
    expect(track).toHaveBeenNthCalledWith(2, "Dagboard rerun after edit", {});
  });

  test("without an edition that counts, counts nothing and throws nothing", () => {
    expect(() =>
      countRunAfterEdit("_root/_private/uncounted", undefined),
    ).not.toThrow();
  });
});
