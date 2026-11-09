// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and DOMPurify read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MarkdownVizWidgetProps } from './config.ts';
import MarkdownWidget from './widget.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Whether the system asks to reduce motion
let reduceMotion = false;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  reduceMotion = false;
  window.matchMedia = vi.fn((query: string) => ({
    matches: reduceMotion && query.includes('prefers-reduced-motion: reduce'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  container.remove();
});

// Draws the widget with this Markdown, and gives what it shows
function draw(value: string | null): HTMLElement {
  act(() =>
    root.render(
      <MantineProvider>
        <MantineEmotionProvider>
          <MarkdownWidget
            label=""
            disabled={false}
            required={false}
            settings={{ CSS: '' } as MarkdownVizWidgetProps['settings']}
            inputs={{ '': value as string }}
            outputs={{}}
            onWidgetUpdate={() => {}}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return container.querySelector('[data-testid="markdown"]')!;
}

const MARKDOWN = `# Title

| a | b |
|---|---|
| 1 | 2 |

![chart](https://example.com/x.png)

See [docs](https://example.com).
`;

describe('MarkdownWidget', () => {
  it('shows a table with its header, rows and cells', () => {
    const shown = draw(MARKDOWN);
    expect(shown.querySelector('h1')!.textContent).toBe('Title');
    const table = shown.querySelector('table')!;
    expect(
      [...table.querySelectorAll('thead th')].map((th) => th.textContent)
    ).toEqual(['a', 'b']);
    expect(
      [...table.querySelectorAll('tbody tr')].map((tr) =>
        [...tr.querySelectorAll('td')].map((td) => td.textContent)
      )
    ).toEqual([['1', '2']]);
  });

  it('shows an image, with its alt text', () => {
    const image = draw(MARKDOWN).querySelector('img')!;
    expect(image.getAttribute('src')).toBe('https://example.com/x.png');
    expect(image.getAttribute('alt')).toBe('chart');
  });

  it('keeps the aspect ratio of an image sized by its width and height', () => {
    const images = [
      ...draw(
        '<img src="a.png" width="2000" height="1000">' +
          '<img src="b.png" width="20" height="10" style="height: 30px">' +
          '<img src="c.png" height="50">'
      ).querySelectorAll('img'),
    ];
    // its height follows the width the card leaves it
    expect(images[0]!.style.height).toBe('auto');
    // a height of its own style, or one with no width, stays as written
    expect(images[1]!.style.height).toBe('30px');
    expect(images[2]!.style.height).toBe('');
    expect(images[2]!.getAttribute('height')).toBe('50');
  });

  it('opens links in a new tab', () => {
    const link = draw(MARKDOWN).querySelector('a')!;
    expect(link.textContent).toBe('docs');
    expect(link.getAttribute('href')).toBe('https://example.com');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('sanitizes the HTML', () => {
    const shown = draw(
      'Hi <script>bad()</script><img src="x" onerror="bad()"> [x](javascript:bad())'
    );
    expect(shown.querySelector('script')).toBeNull();
    expect(shown.querySelector('img')!.getAttribute('onerror')).toBeNull();
    expect(shown.querySelector('a')?.getAttribute('href') ?? '').not.toMatch(
      /javascript/
    );
  });

  it('keeps its style elements and forms out of the page', () => {
    const shown = draw(
      'Hello\n\n<style>body { display: none }</style>\n\n' +
        '<form action="https://elsewhere.example/x" method="post">' +
        '<input name="key"><textarea></textarea><select><option>a</option></select>' +
        '<button>Send</button></form>'
    );
    expect(shown.textContent).toContain('Hello');
    expect(
      shown.querySelector('style, form, input, textarea, select, button')
    ).toBeNull();
  });

  it('draws an element that fixes its position inside its own box, not over the app', () => {
    const shown = draw(
      'Hello\n\n<div style="position: fixed; inset: 0; z-index: 10000">Over</div>'
    );
    const over = shown.querySelector('div')!;
    // The style attribute is kept, so it's the box around the Markdown that keeps it in
    expect(over.style.position).toBe('fixed');
    let box: HTMLElement | null = over.parentElement;
    while (box && !box.style.contain.includes('paint')) box = box.parentElement;
    expect(box).not.toBeNull();
    expect(container.contains(box)).toBe(true);
  });

  it('shows the controls of every video and sound, so one that plays by itself can be paused or muted', () => {
    const shown = draw(
      '<video autoplay loop muted src="https://example.com/clip.mp4">' +
        '<track kind="captions" src="clip.vtt" srclang="en"></video>\n\n' +
        '<audio autoplay src="https://example.com/sound.mp3"></audio>'
    );
    const media = [...shown.querySelectorAll('video, audio')];
    expect(media.map((element) => element.tagName)).toEqual(['VIDEO', 'AUDIO']);
    expect(media.every((element) => element.hasAttribute('controls'))).toBe(
      true
    );
    // the captions stay
    expect(shown.querySelector('video track')!.getAttribute('kind')).toBe(
      'captions'
    );
  });

  it("keeps a marquee's text still", () => {
    const shown = draw('<marquee>Prices updated</marquee>');
    expect(shown.querySelector('marquee')).toBeNull();
    expect(shown.textContent).toContain('Prices updated');
  });

  it("shows a task list's checkboxes, which can't be changed", () => {
    const boxes = [
      ...draw('- [x] done\n- [ ] to do').querySelectorAll('input'),
    ];
    expect(boxes.map((box) => box.type)).toEqual(['checkbox', 'checkbox']);
    expect(boxes.map((box) => box.checked)).toEqual([true, false]);
    expect(boxes.every((box) => box.disabled)).toBe(true);
  });

  it("gives each block of text its own text's direction, as Arabic or Hebrew need", () => {
    const shown = draw(
      '# تقرير\n\nالمبيعات ارتفعت.\n\n- بند\n\n| a |\n|---|\n| 1 |\n\nEnglish.'
    );
    const blocks = [...shown.querySelectorAll('h1, p, li, th, td')];
    expect(blocks.map((block) => block.tagName)).toEqual([
      'H1',
      'P',
      'LI',
      'TH',
      'TD',
      'P',
    ]);
    expect(blocks.map((block) => block.getAttribute('dir'))).toEqual([
      'auto',
      'auto',
      'auto',
      'auto',
      'auto',
      'auto',
    ]);
  });

  it('shows the new value after another run, and nothing when it is missing', () => {
    expect(draw('# First').textContent!.trim()).toBe('First');
    expect(draw('# Second').textContent!.trim()).toBe('Second');
    expect(draw(null).textContent).toBe('');
  });

  describe('an animated image', () => {
    // A 1×1 GIF of two frames, red then blue, that loops
    const GIF =
      'R0lGODlhAQABAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAQABAAAIBAABBAQAIfkEAQoAAQAsAAAAAAEAAQCBAAD/AAAAAAAAAAAACAQAAQQEADs=';
    const GIF_URL = `data:image/gif;base64,${GIF}`;
    // A 1×1 PNG, a still image
    const PNG_URL =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    // What the canvas gives for a still of the GIF's first frame
    const STILL = 'data:image/png;base64,c3RpbGw=';
    const MOVING = `![Orbit](${GIF_URL})\n\n![Logo](${PNG_URL})\n\n<img src="${GIF_URL}" alt="Orbit again">`;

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
      vi.spyOn(window, 'Image').mockImplementation(
        LoadingImage as unknown as typeof Image
      );
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(STILL);
    });

    const button = () => container.querySelector('button')!;
    const shown = () =>
      [...container.querySelectorAll('img')].map((image) => [
        image.getAttribute('alt'),
        image.getAttribute('src'),
      ]);

    it('can be paused, showing a still of its first frame, and played again', async () => {
      draw(MOVING);
      expect(button().getAttribute('aria-label')).toBe('Pause animation');
      expect(shown()).toEqual([
        ['Orbit', GIF_URL],
        ['Logo', PNG_URL],
        ['Orbit again', GIF_URL],
      ]);
      await act(async () => button().click());
      expect(button().getAttribute('aria-label')).toBe('Play animation');
      expect(shown()).toEqual([
        ['Orbit', STILL],
        ['Logo', PNG_URL],
        ['Orbit again', STILL],
      ]);
      await act(async () => button().click());
      expect(button().getAttribute('aria-label')).toBe('Pause animation');
      expect(shown()).toEqual([
        ['Orbit', GIF_URL],
        ['Logo', PNG_URL],
        ['Orbit again', GIF_URL],
      ]);
    });

    it('starts paused while the system asks to reduce motion', async () => {
      reduceMotion = true;
      await act(async () => draw(MOVING));
      expect(button().getAttribute('aria-label')).toBe('Play animation');
      expect(shown()[0]).toEqual(['Orbit', STILL]);
    });

    it("hides its motion while its still isn't drawn", () => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
      reduceMotion = true;
      draw(MOVING);
      const [orbit, logo] = container.querySelectorAll('img');
      expect(orbit!.style.opacity).toBe('0');
      expect(orbit!.getAttribute('alt')).toBe('Orbit');
      expect(logo!.style.opacity).toBe('');
    });

    it('keeps the rest of the Markdown as it is while it pauses, its videos playing on', async () => {
      draw(`${MOVING}\n\n<video src="https://example.com/clip.mp4"></video>`);
      const video = container.querySelector('video');
      await act(async () => button().click());
      expect(container.querySelector('video')).toBe(video);
    });

    it("pauses only the images it found animated, whatever the Markdown's attributes say", async () => {
      draw(
        `![Orbit](${GIF_URL})\n\n<img src="${PNG_URL}" alt="Logo" data-animated="0">`
      );
      await act(async () => button().click());
      expect(shown()).toEqual([
        ['Orbit', STILL],
        ['Logo', PNG_URL],
      ]);
    });

    it('shows no pause button for still images or images at a web address', () => {
      draw(`![Logo](${PNG_URL})\n\n![Chart](https://example.com/x.gif)`);
      expect(container.querySelector('button')).toBeNull();
    });
  });

  it('plays no video by itself while the system asks to reduce motion', () => {
    reduceMotion = true;
    const video = draw(
      '<video autoplay loop muted src="https://example.com/clip.mp4"></video>'
    ).querySelector('video')!;
    expect(video.hasAttribute('autoplay')).toBe(false);
    expect(video.hasAttribute('controls')).toBe(true);
  });

  it('keeps a video playing by itself otherwise, with its controls', () => {
    const video = draw(
      '<video autoplay loop muted src="https://example.com/clip.mp4"></video>'
    ).querySelector('video')!;
    expect(video.hasAttribute('autoplay')).toBe(true);
  });
});
