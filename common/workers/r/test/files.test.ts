// R_FILES, the files the host joins into the bridge's code, against R/'s own: a file it leaves out
// would never load, and the webR host's assets copy every file of R/.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { R_FILES } from '../src/bridge.ts';

describe('R_FILES', () => {
  it('lists every file of R/ once', () => {
    const files = readdirSync(new URL('../R/', import.meta.url)).filter((name) => name.endsWith('.R'));
    expect([...R_FILES].sort()).toEqual(files.sort());
  });
});
