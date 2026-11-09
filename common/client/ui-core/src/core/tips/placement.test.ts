// Where a first-use tip goes: beside its anchor, inside the window, covering no result
// when it can.
import { describe, expect, test } from 'vitest';

import {
  BESIDE_MIN_WIDTH,
  placeBeside,
  placeTip,
  TIP_WIDTH,
  type Box,
  type Placement,
} from './placement.ts';

const WINDOW = { width: 1280, height: 800 };
const HEIGHT = 160;

const box = (
  left: number,
  top: number,
  width: number,
  height: number
): Box => ({
  left,
  top,
  width,
  height,
});

const covers = (place: Placement, result: Box) =>
  place.left < result.left + result.width &&
  result.left < place.left + place.width &&
  place.top < result.top + result.height &&
  result.top < place.top + HEIGHT;

const inside = (place: Placement, window = WINDOW) =>
  place.left >= 16 &&
  place.top >= 16 &&
  place.left + place.width <= window.width - 16 &&
  place.top + HEIGHT <= window.height - 16;

describe('placeTip', () => {
  test('puts the tip under an anchor in the top half, centred on it', () => {
    const anchor = box(500, 20, 120, 32);
    const place = placeTip(anchor, HEIGHT, [], WINDOW);
    expect(place).toEqual({
      width: TIP_WIDTH,
      top: 62,
      left: 560 - TIP_WIDTH / 2,
    });
  });

  test('puts the tip over an anchor in the bottom half', () => {
    const anchor = box(500, 700, 120, 40);
    const place = placeTip(anchor, HEIGHT, [], WINDOW);
    expect(place.top + HEIGHT).toBeLessThanOrEqual(anchor.top);
    expect(inside(place)).toBe(true);
  });

  test('moves over an anchor in the top half when a result is under it', () => {
    const anchor = box(100, 300, 120, 32);
    const results = [box(0, 340, 640, 460)];
    const place = placeTip(anchor, HEIGHT, results, WINDOW);
    expect(place.top + HEIGHT).toBeLessThanOrEqual(anchor.top);
    expect(inside(place)).toBe(true);
    expect(results.some((result) => covers(place, result))).toBe(false);
  });

  test('moves to the right when results are under the anchor and there is no room over it', () => {
    const anchor = box(500, 20, 120, 32);
    const results = [box(0, 60, 620, 740), box(960, 0, 320, 800)];
    const place = placeTip(anchor, HEIGHT, results, WINDOW);
    expect(place.left).toBe(anchor.left + anchor.width + 10);
    expect(inside(place)).toBe(true);
    expect(results.some((result) => covers(place, result))).toBe(false);
  });

  test("takes the left side when the others cover a result and it doesn't", () => {
    const anchor = box(800, 300, 120, 32);
    const results = [box(795, 0, 485, 295), box(795, 335, 485, 465)];
    const place = placeTip(anchor, HEIGHT, results, WINDOW);
    expect(place.left + place.width).toBe(anchor.left - 10);
    expect(results.some((result) => covers(place, result))).toBe(false);
  });

  test('covers as little as it can when every side covers a result', () => {
    const anchor = box(500, 20, 120, 32);
    // All of the place under the anchor and at its left, and three quarters of the place at its right
    const results = [box(0, 60, WINDOW.width, 700), box(100, 0, 400, 60)];
    const place = placeTip(anchor, HEIGHT, results, WINDOW);
    expect(inside(place)).toBe(true);
    expect(place.left).toBe(anchor.left + anchor.width + 10);
  });

  test('goes inside an anchor as wide as the window, such as the input panel, at its end, when every side covers a result', () => {
    const anchor = box(24, 112, 1232, 96);
    const results = [box(30, 258, 1220, 460)];
    const place = placeTip(anchor, HEIGHT, results, WINDOW);
    expect(place).toEqual({
      width: TIP_WIDTH,
      top: 122,
      left: 24 + 1232 - 48 - TIP_WIDTH,
    });
    // It covers only the top of the result under the panel, where under the panel covers most of it
    expect(place.top + HEIGHT - 258).toBe(24);
  });

  test("keeps off the assistant's drawer beside an anchor at the page's end, such as the dagboard's +", () => {
    const drawer = box(960, 0, 320, 800);
    const anchor = box(900, 700, 40, 40);
    const place = placeTip(anchor, HEIGHT, [drawer], WINDOW);
    expect(inside(place)).toBe(true);
    expect(covers(place, drawer)).toBe(false);
    expect(place.left + place.width).toBe(anchor.left - 10);
  });

  test('keeps the old place inside a tall anchor, such as the code editor', () => {
    const anchor = box(300, 100, 600, 500);
    expect(placeTip(anchor, HEIGHT, [box(0, 0, 1280, 800)], WINDOW)).toEqual({
      width: TIP_WIDTH,
      top: 110,
      left: 310,
    });
  });

  test("moves up inside a tall anchor low in the window, such as the dagboard's grid, so its end stays inside", () => {
    // A tip as tall as large text makes it
    const tall = 410;
    const place = placeTip(box(170, 497, 1060, 700), tall, [], WINDOW);
    expect(place).toEqual({ width: TIP_WIDTH, top: WINDOW.height - 16 - tall, left: 180 });
  });

  test('keeps the tip inside a window too small for any side, as far as it goes', () => {
    const small = { width: 300, height: 150 };
    const place = placeTip(box(150, 60, 100, 30), HEIGHT, [], small);
    expect(place).toEqual({ width: small.width - 32, top: 16, left: 16 });
  });
});

describe('placeBeside', () => {
  // A dialog in the middle of the window, and a field in it
  const dialog = box(320, 40, 640, 600);
  const field = box(360, 400, 560, 36);

  test('puts the popover beside a dialog that its anchor is in, level with it, covering none of the dialog', () => {
    const place = placeBeside(field, dialog, HEIGHT, WINDOW)!;
    expect(place).toEqual({ width: 294, top: 400, left: 970 });
    expect(covers(place, dialog)).toBe(false);
    expect(inside(place)).toBe(true);
  });

  test('takes the side with more room, as wide as a tip at most', () => {
    const left = placeBeside(field, box(700, 40, 500, 600), HEIGHT, WINDOW)!;
    expect(left).toEqual({
      width: TIP_WIDTH,
      top: 400,
      left: 700 - 10 - TIP_WIDTH,
    });
  });

  test("keeps the popover inside the window's height", () => {
    const low = placeBeside(box(360, 700, 560, 36), dialog, HEIGHT, WINDOW)!;
    expect(low.top + HEIGHT).toBe(WINDOW.height - 16);
  });

  test('gives up when neither side has room for its narrowest', () => {
    const wide = box(100, 40, 1080, 600);
    expect(placeBeside(field, wide, HEIGHT, WINDOW)).toBeUndefined();
    // A dialog that leaves just enough room at its right
    const room = WINDOW.width - BESIDE_MIN_WIDTH - 10 - 16;
    expect(
      placeBeside(field, box(0, 40, room, 600), HEIGHT, WINDOW)?.width
    ).toBe(BESIDE_MIN_WIDTH);
  });
});
