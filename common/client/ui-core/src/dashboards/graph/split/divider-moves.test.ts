// Where the split's divider goes: a drag past either end closes or expands the graph, Home and
// End pressed again at their end do the same, and the other keys move it by a step or to an end.
import { describe, expect, it } from 'vitest';

import {
  MAX_SPLIT_SIZE,
  MIN_SPLIT_SIZE,
} from '../../../core/hooks/useLayoutStore.ts';
import { dragSnap, keyEnd, keySize } from './divider-moves.ts';

describe('dragSnap', () => {
  it('closes the graph under a tenth of the split, or near the top', () => {
    expect(dragSnap(90, 1000)).toBe('close');
    expect(dragSnap(47, 400)).toBe('close');
    expect(dragSnap(-20, 1000)).toBe('close');
  });

  it('expands the graph over nine tenths of the split, or near the bottom', () => {
    expect(dragSnap(910, 1000)).toBe('expand');
    expect(dragSnap(353, 400)).toBe('expand');
    expect(dragSnap(1200, 1000)).toBe('expand');
  });

  it('leaves the graph in between', () => {
    expect(dragSnap(100, 1000)).toBeUndefined();
    expect(dragSnap(500, 1000)).toBeUndefined();
    expect(dragSnap(900, 1000)).toBeUndefined();
    expect(dragSnap(48, 400)).toBeUndefined();
    expect(dragSnap(352, 400)).toBeUndefined();
  });
});

describe('keyEnd', () => {
  it('closes with Home and expands with End, only at their end', () => {
    expect(keyEnd('Home', MIN_SPLIT_SIZE)).toBe('close');
    expect(keyEnd('Home', MIN_SPLIT_SIZE - 1)).toBe('close');
    expect(keyEnd('Home', MIN_SPLIT_SIZE + 1)).toBeUndefined();
    expect(keyEnd('End', MAX_SPLIT_SIZE)).toBe('expand');
    expect(keyEnd('End', MAX_SPLIT_SIZE - 1)).toBeUndefined();
  });

  it('ignores the other keys', () => {
    expect(keyEnd('ArrowUp', MIN_SPLIT_SIZE)).toBeUndefined();
    expect(keyEnd('End', MIN_SPLIT_SIZE)).toBeUndefined();
  });
});

describe('keySize', () => {
  it('moves by a step with the arrows, and a bigger one with Shift', () => {
    expect(keySize('ArrowUp', 50, false)).toBe(48);
    expect(keySize('ArrowDown', 50, false)).toBe(52);
    expect(keySize('ArrowUp', 50, true)).toBe(40);
    expect(keySize('ArrowDown', 50, true)).toBe(60);
  });

  it('moves to an end with Home and End', () => {
    expect(keySize('Home', 50, false)).toBe(MIN_SPLIT_SIZE);
    expect(keySize('End', 50, true)).toBe(MAX_SPLIT_SIZE);
  });

  it('moves nothing with other keys', () => {
    expect(keySize('ArrowLeft', 50, false)).toBeUndefined();
    expect(keySize('a', 50, false)).toBeUndefined();
  });
});
