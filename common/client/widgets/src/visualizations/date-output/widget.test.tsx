// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from "react";
import { MantineProvider } from "@mantine/core";
import { chooseLocale, ENGLISH } from "@microquant/model/core/i18n/locale";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DateVizWidgetProps } from "./config.ts";
import DateWidget from "./widget.tsx";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  act(() => root.unmount());
  container.remove();
  await chooseLocale(ENGLISH);
});

// Draws the widget with this value and Format, and gives the text it shows
function draw(value: Date | null | undefined, format: string): string {
  act(() =>
    root.render(
      <MantineProvider>
        <DateWidget
          label=""
          disabled={false}
          required={false}
          settings={{ Format: format } as DateVizWidgetProps["settings"]}
          inputs={{ "": value as Date }}
          outputs={{}}
          onWidgetUpdate={() => {}}
        />
      </MantineProvider>,
    ),
  );
  return container.querySelector("p")!.textContent!;
}

// Late on 5 Oct 2026 in UTC, and already 6 Oct east of it
const LATE = new Date(Date.UTC(2026, 9, 5, 23, 30, 15));

describe("DateWidget", () => {
  it.each([
    ["YYYY-MM-DD", "2026-10-05"],
    ["DD/MM/YYYY", "05/10/2026"],
    ["MMMM D, YYYY", "October 5, 2026"],
    ["ddd D MMM", "Mon 5 Oct"],
  ])("shows the date in %s as %s", (format, shown) => {
    expect(draw(LATE, format)).toBe(shown);
  });

  it("shows the day in UTC, whatever the chosen time zone", async () => {
    await chooseLocale({ ...ENGLISH, timeZone: "Asia/Tokyo" });
    expect(draw(LATE, "YYYY-MM-DD")).toBe("2026-10-05");
  });

  it("is blank when the value is missing", () => {
    expect(draw(null, "YYYY-MM-DD")).toBe("");
    expect(draw(undefined, "YYYY-MM-DD")).toBe("");
  });
});
