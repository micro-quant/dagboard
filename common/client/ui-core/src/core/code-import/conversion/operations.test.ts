// A conversion's operations as the user reads them: what each did, to what it named.
import { describe as group, expect, it } from 'vitest';

import { describe } from './operations.ts';

const operation = (name: string, target: string) => ({ agent: 'coordinator', operation: name, target });

group("an operation's text", () => {
  it('is its verb and its target', () => {
    expect(describe(operation('read_code', 'report.ipynb'))).toBe('read report.ipynb');
    expect(describe(operation('list_functions', ''))).toBe('listed the Logic Bricks');
  });

  it("names a dagboard by its name, and a hand-off by its specialist", () => {
    expect(describe(operation('save_dagboard', 'mq.dagboard.Dagboard/_root/_private/Sales'))).toBe('saved the dagboard Sales');
    expect(describe(operation('ask_specialist', 'notebook'))).toBe('handed the file to the notebook specialist');
  });

  it("is the operation's own name when it has no verb", () => {
    expect(describe(operation('summon_owl', 'night'))).toBe('summon_owl night');
  });
});
