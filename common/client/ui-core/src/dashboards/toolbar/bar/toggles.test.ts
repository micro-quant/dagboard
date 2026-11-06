// The toolbar's Edit and Graph: whether Graph is on, the edit mode each press sets, and the view
// a press of Graph opens.
import { describe, expect, it } from 'vitest';

import {
  editModeAfterEdit,
  editModeAfterGraph,
  graphViewOf,
  isGraphOnOf,
} from './toggles.ts';

describe("the toolbar's Edit and Graph", () => {
  it("count Graph on in edit mode's graph, and else while the graph shows", () => {
    expect(isGraphOnOf('graph', false)).toBe(true);
    expect(isGraphOnOf('layout', true)).toBe(false);
    expect(isGraphOnOf(undefined, true)).toBe(true);
    expect(isGraphOnOf(undefined, false)).toBe(false);
  });

  it('turn Edit off, or on in the graph while it shows, else in the layout', () => {
    expect(editModeAfterEdit(true, true)).toBeUndefined();
    expect(editModeAfterEdit(true, false)).toBeUndefined();
    expect(editModeAfterEdit(false, true)).toBe('graph');
    expect(editModeAfterEdit(false, false)).toBe('layout');
  });

  it("switch edit mode's Graph between the graph and the layout", () => {
    expect(editModeAfterGraph(true)).toBe('layout');
    expect(editModeAfterGraph(false)).toBe('graph');
  });

  it('open the dagboard alone, the split where offered, or the graph alone', () => {
    expect(graphViewOf(true, true, true)).toBe('dagboard');
    expect(graphViewOf(false, true, true)).toBe('split');
    expect(graphViewOf(false, true, false)).toBe('graph');
    expect(graphViewOf(false, false, true)).toBe('graph');
  });
});
