// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from "react";
import { MantineProvider } from "@mantine/core";
import { chooseLocale, ENGLISH } from "@microquant/model/core/i18n/locale";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DatetimeVizWidgetProps } from "./config.ts";
import DateTimeWidget from "./widget.tsx";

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
        <DateTimeWidget
          label=""
          disabled={false}
          required={false}
          settings={{ Format: format } as DatetimeVizWidgetProps["settings"]}
          inputs={{ "": value as Date }}
          outputs={{}}
          onWidgetUpdate={() => {}}
        />
      </MantineProvider>,
    ),
  );
  return container.querySelector("p")!.textContent!;
}

// 23:30:15 on 5 Oct 2026 in UTC
const MOMENT = new Date(Date.UTC(2026, 9, 5, 23, 30, 15));

const pad = (n: number) => String(n).padStart(2, "0");

describe("DateTimeWidget", () => {
  // A chosen time zone, so that the text doesn't depend on the machine's
  it.each([
    ["Asia/Tokyo", "YYYY-MM-DD HH:mm:ss", "2026-10-06 08:30:15"],
    ["America/New_York", "YYYY-MM-DD HH:mm:ss", "2026-10-05 19:30:15"],
    ["UTC", "YYYY-MM-DD HH:mm:ss", "2026-10-05 23:30:15"],
    ["Asia/Tokyo", "ddd D MMM YYYY, h:mm A", "Tue 6 Oct 2026, 8:30 AM"],
  ])("shows the moment in %s with %s as %s", async (timeZone, format, shown) => {
    await chooseLocale({ ...ENGLISH, timeZone });
    expect(draw(MOMENT, format)).toBe(shown);
  });

  it("shows the browser's time where the time zone is automatic", () => {
    // The expected text from the Date's own local fields, so it holds in any machine's time zone
    const local = `${MOMENT.getFullYear()}-${pad(MOMENT.getMonth() + 1)}-${pad(MOMENT.getDate())} ${pad(MOMENT.getHours())}:${pad(MOMENT.getMinutes())}:${pad(MOMENT.getSeconds())}`;
    expect(draw(MOMENT, "YYYY-MM-DD HH:mm:ss")).toBe(local);
  });

  it("is blank when the value is missing", async () => {
    await chooseLocale({ ...ENGLISH, timeZone: "Asia/Tokyo" });
    expect(draw(null, "YYYY-MM-DD HH:mm:ss")).toBe("");
    expect(draw(undefined, "YYYY-MM-DD HH:mm:ss")).toBe("");
  });
});
