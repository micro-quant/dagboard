// The dagboards' ids that Share via git lists: each once, in order.
import { describe, expect, it } from 'vitest';

import { dagboardIds } from './useDagboardIds.ts';

describe('dagboardIds', () => {
  it('lists each id once, sorted', () => {
    expect(
      dagboardIds([
        { dashboardId: 'rates' },
        { dashboardId: 'fx' },
        { dashboardId: 'rates' },
      ])
    ).toEqual(['fx', 'rates']);
  });

  it('lists none for no dagboards', () => {
    expect(dagboardIds([])).toEqual([]);
  });
});
