import { describe, expect, test } from "vitest";

import { covers, refreshKeyOf, RunningRefreshes } from "./refresh-keys.ts";

describe("refresh keys", () => {
  test("a brick's refresh goes by its node id, and the whole dagboard's by 'all'", () => {
    expect(refreshKeyOf(4)).toBe(4);
    expect(refreshKeyOf()).toBe("all");
  });

  test("a whole refresh covers every brick's", () => {
    expect(covers(new Set([4]), 4)).toBe(true);
    expect(covers(new Set([4]), 5)).toBe(false);
    expect(covers(new Set(["all"]), 5)).toBe(true);
    expect(covers(new Set([4]), "all")).toBe(false);
  });

  test("a refresh runs until every overlapping start of it has ended", () => {
    const running = new RunningRefreshes();
    const first = running.start(4);
    const second = running.start(4);
    expect(running.has(4)).toBe(true);
    first();
    expect(running.has(4)).toBe(true);
    second();
    expect(running.has(4)).toBe(false);
    expect(covers(running, 4)).toBe(false);
  });
});
