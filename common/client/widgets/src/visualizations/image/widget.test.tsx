// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from "react";
import { MantineProvider } from "@mantine/core";
import { MantineEmotionProvider } from "@mantine/emotion";
import de from "@microquant/model/core/i18n/catalogs/de.json";
import {
  addLanguage,
  chooseLocale,
  ENGLISH,
} from "@microquant/model/core/i18n/locale";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ImageVizWidgetProps } from "./config.ts";
import ImageWidget from "./widget.tsx";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// A 1×1 PNG
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
// A 1×1 GIF of two frames, red then blue, that loops
const GIF =
  "R0lGODlhAQABAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAQABAAAIBAABBAQAIfkEAQoAAQAsAAAAAAEAAQCBAAD/AAAAAAAAAAAACAQAAQQEADs=";
// What the canvas gives for a still of the GIF's first frame
const STILL = "data:image/png;base64,c3RpbGw=";

// Whether the system asks to reduce motion
let reduceMotion = false;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  reduceMotion = false;
  window.matchMedia = vi.fn((query: string) => ({
    matches: reduceMotion && query.includes("prefers-reduced-motion: reduce"),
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
  vi.restoreAllMocks();
  container.remove();
  await chooseLocale(ENGLISH);
});

function draw(label: string, value = PNG, type = "image/png") {
  act(() =>
    root.render(
      <MantineProvider>
        <MantineEmotionProvider>
          <ImageWidget
            label={label}
            disabled={false}
            required={false}
            settings={
              {
                CSS: "",
                "Image Fit": "contain",
                "Image Height": "100%",
                "Image Width": "100%",
              } as ImageVizWidgetProps["settings"]
            }
            inputs={{ "": { typeRef: type, value } }}
            outputs={{}}
            onWidgetUpdate={() => {}}
          />
        </MantineEmotionProvider>
      </MantineProvider>,
    ),
  );
}

describe("ImageWidget", () => {
  it("describes the image by the widget's label", () => {
    draw("Sales by region");
    expect(container.querySelector("img")!.alt).toBe("Sales by region");
  });

  it("describes an image without a label as an image", () => {
    draw("");
    expect(container.querySelector("img")!.alt).toBe("Image");
    draw("  ");
    expect(container.querySelector("img")!.alt).toBe("Image");
  });

  it("describes it in the app's language", async () => {
    addLanguage("de", async () => ({ catalog: de }));
    await chooseLocale({ ...ENGLISH, language: "de" });
    draw("");
    expect(container.querySelector("img")!.alt).toBe("Bild");
    act(() =>
      container.querySelector("img")!.dispatchEvent(new Event("error")),
    );
    expect(container.querySelector("p")!.textContent).toBe("Das Bild konnte nicht geladen werden");
  });

  it("says when the image didn't load, and tries a new value again", () => {
    draw("Logo", "bm90IGFuIGltYWdl");
    act(() =>
      container.querySelector("img")!.dispatchEvent(new Event("error")),
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("p")!.textContent).toBe("Couldn't load the image");
    draw("Logo");
    expect(container.querySelector("img")!.alt).toBe("Logo");
  });

  it("shows no pause button on a still image", () => {
    draw("Logo");
    expect(container.querySelector("button")).toBeNull();
  });

  describe("an animated image", () => {
    beforeEach(() => {
      // jsdom loads no images and draws no canvas: an image loads as its source is set, and a
      // canvas gives the still
      class LoadingImage {
        onload: (() => void) | null = null;
        naturalWidth = 1;
        naturalHeight = 1;
        set src(_: string) {
          queueMicrotask(() => this.onload?.());
        }
      }
      vi.spyOn(window, "Image").mockImplementation(
        LoadingImage as unknown as typeof Image,
      );
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(STILL);
    });

    const button = () => container.querySelector("button")!;
    const shownSrc = () => container.querySelector("img")!.getAttribute("src");

    it("can be paused, showing a still of its first frame, and played again", async () => {
      draw("Orbit", GIF, "image/gif");
      expect(button().getAttribute("aria-label")).toBe("Pause animation");
      expect(shownSrc()).toBe(`data:image/gif;base64,${GIF}`);
      await act(async () => button().click());
      expect(button().getAttribute("aria-label")).toBe("Play animation");
      expect(shownSrc()).toBe(STILL);
      expect(container.querySelector("img")!.alt).toBe("Orbit");
      await act(async () => button().click());
      expect(button().getAttribute("aria-label")).toBe("Pause animation");
      expect(shownSrc()).toBe(`data:image/gif;base64,${GIF}`);
    });

    it("starts paused while the system asks to reduce motion", async () => {
      reduceMotion = true;
      await act(async () => draw("Orbit", GIF, "image/gif"));
      expect(button().getAttribute("aria-label")).toBe("Play animation");
      expect(shownSrc()).toBe(STILL);
    });

    it("hides its motion while its still isn't drawn", () => {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
      reduceMotion = true;
      draw("Orbit", GIF, "image/gif");
      expect(container.querySelector("img")!.style.opacity).toBe("0");
    });

    it("tells a GIF by its bytes, whatever its type", () => {
      draw("Orbit", GIF, "application/octet-stream");
      expect(button().getAttribute("aria-label")).toBe("Pause animation");
    });
  });
});
