// A function id in another bucket than the workspace's own, such as a library brick's name with
// its first part left out: the error says what a brick's name looks like.

import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { brickId, temporaryName } from '../../src/registry/brick-id.ts';

describe('temporaryName', () => {
  it("names the workspace's own bricks, and says what names look like for another bucket", () => {
    expect(temporaryName({ bucket: '_private', name: 'double' })).toBe('double');
    const id = brickId('_root.examples/feeds.frankfurter.fx_ts');
    expect(id).toEqual({ kind: 'temporary', bucket: '_root.examples', name: 'feeds.frankfurter.fx_ts' });
    expect(() => temporaryName(id as { bucket: string; name: string })).toThrow(
      expect.objectContaining({
        code: Code.NOT_FOUND,
        message: expect.stringMatching(/bucket here: your own bricks have bare names, such as double, .* such as microquant\/brickutils\/txt\.uppercase$/),
      }),
    );
  });
});
