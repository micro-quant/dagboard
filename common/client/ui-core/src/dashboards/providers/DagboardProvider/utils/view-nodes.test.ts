import { getMockMMDashboardWrapper } from "@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/market-movers/getMockMMDashboardWrapper";
import { visibleNodeIds } from "@microquant/model/dashboards/utils/visible-node-ids";
import { describe, expect, test } from "vitest";

import { viewChanged, viewNodeIds } from "./view-nodes.ts";

const wrapper = getMockMMDashboardWrapper("Market Movers");
const [firstTabId, secondTabId] = wrapper.dashboard.tabIds;

describe("the nodes a dagboard's view shows", () => {
  test("are the active tab's, or every tab's in a report, each once", () => {
    const view = { ...wrapper, activeTabId: firstTabId!, showsEveryTab: false };
    expect(viewNodeIds(view)).toEqual(visibleNodeIds(wrapper, firstTabId!));
    const everyTab = wrapper.dashboard.tabIds.flatMap((tabId) =>
      visibleNodeIds(wrapper, tabId),
    );
    expect(viewNodeIds({ ...view, showsEveryTab: true })).toEqual([
      ...new Set(everyTab),
    ]);
  });

  test("may change with the tab, a report or the layout, and not otherwise", () => {
    const view = { ...wrapper, activeTabId: firstTabId!, showsEveryTab: false };
    expect(viewChanged({ ...view }, view)).toBe(false);
    expect(viewChanged({ ...view, activeTabId: secondTabId! }, view)).toBe(
      true,
    );
    expect(viewChanged({ ...view, showsEveryTab: true }, view)).toBe(true);
    expect(viewChanged({ ...view, tabsById: { ...view.tabsById } }, view)).toBe(
      true,
    );
    expect(
      viewChanged(
        { ...view, outputPanelsById: { ...view.outputPanelsById } },
        view,
      ),
    ).toBe(true);
  });
});
