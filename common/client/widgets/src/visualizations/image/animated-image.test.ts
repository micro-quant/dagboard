import { describe, expect, it } from 'vitest';

import { isAnimatedImage } from './animated-image.ts';

// Each image is 1×1 pixel: a red frame, then a blue one where it's animated
const GIF_ANIMATED =
  'R0lGODlhAQABAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAQABAAAIBAABBAQAIfkEAQoAAQAsAAAAAAEAAQCBAAD/AAAAAAAAAAAACAQAAQQEADs=';
const GIF_STILL = 'R0lGODdhAgACAIAAAAAAAAAAACwAAAAAAgACAAAIBgABCAQQEAA7';
const PNG_ANIMATED =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAABAAAAAQAAAAAAAAAAAAAAAQAAa0r2gQAAAAxJREFUeJxj+M/AAAADAQEAyf6S7wAAABpmY1RMAAAAAQAAAAEAAAABAAAAAAAAAAAAAAABAADwORxVAAAAEGZkQVQAAAACeJxjYGD4DwABAwEAaL/t9AAAAABJRU5ErkJggg==';
const PNG_STILL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const WEBP_ANIMATED =
  'UklGRoQAAABXRUJQVlA4WAoAAAACAAAAAAAAAAAAQU5JTQYAAAAAAAAAAABBTk1GKAAAAAAAAAAAAAAAAAAAAAAAAAJWUDhMDwAAAC8AAAAABxD9j/4HIqL/AQBBTk1GKAAAAAAAAAAAAAAAAAAAAAAAAABWUDhMDwAAAC8AAAAABxDR//4HIqL/AQA=';
const WEBP_STILL = 'UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA';

describe('isAnimatedImage', () => {
  it('tells an animated GIF, PNG or WebP by its frames', () => {
    expect(isAnimatedImage(GIF_ANIMATED)).toBe(true);
    expect(isAnimatedImage(PNG_ANIMATED)).toBe(true);
    expect(isAnimatedImage(WEBP_ANIMATED)).toBe(true);
  });

  it('takes a GIF, PNG or WebP of one frame as still', () => {
    expect(isAnimatedImage(GIF_STILL)).toBe(false);
    expect(isAnimatedImage(PNG_STILL)).toBe(false);
    expect(isAnimatedImage(WEBP_STILL)).toBe(false);
  });

  it('takes other bytes, cut ones and text that is not base64 as still', () => {
    expect(
      isAnimatedImage(btoa('<svg xmlns="http://www.w3.org/2000/svg"/>'))
    ).toBe(false);
    expect(isAnimatedImage(GIF_ANIMATED.slice(0, 40))).toBe(false);
    expect(isAnimatedImage('not base64!')).toBe(false);
    expect(isAnimatedImage('')).toBe(false);
  });
});
