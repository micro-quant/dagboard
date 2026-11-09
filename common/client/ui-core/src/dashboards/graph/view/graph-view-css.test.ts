import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const css = readFileSync(
  new URL('./graph-view.module.css', import.meta.url),
  'utf8'
);

/** The declarations of the rule that `selector` opens */
function rule(selector: string) {
  const start = css.indexOf(`\n${selector} {`);
  expect(start).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf('}', start));
}

describe("the graph's canvas", () => {
  test('rings its keyboard focus with an outline, which forced colours keep, not a box-shadow, which they drop', () => {
    const focused = rule('.pane:focus-visible');
    expect(focused).toContain('outline: 2px solid');
    expect(focused).not.toContain('box-shadow');
  });
});
