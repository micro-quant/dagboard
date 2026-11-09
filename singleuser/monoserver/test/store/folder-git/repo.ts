// A `.git` folder in memory, written by hand, for the git reader's tests: files at their paths,
// and loose objects under the ids a test gives them, which the reader takes as given.

import { zlibSync } from 'fflate';
import { writeFile } from '../../../src/store/folder/handles.ts';
import { MemoryFolder } from '../memory-folder.ts';

export const bytes = (text: string) => new TextEncoder().encode(text);

/** The id made of `char` 40 times, such as `id('a')`. */
export const id = (char: string) => char.repeat(40);

export class GitFolder {
  readonly dir = new MemoryFolder({ name: '.git' });

  async write(path: string, content: string | Uint8Array): Promise<this> {
    await writeFile(this.dir, path, typeof content === 'string' ? bytes(content) : content);
    return this;
  }

  /** Writes a loose object of `type` as git does, deflated after its header. */
  async object(name: string, type: string, content: string | Uint8Array): Promise<this> {
    const body = typeof content === 'string' ? bytes(content) : content;
    const whole = new Uint8Array([...bytes(`${type} ${body.length}\0`), ...body]);
    return this.write(`objects/${name.slice(0, 2)}/${name.slice(2)}`, zlibSync(whole));
  }
}

/** A tree's bytes: each entry's mode and name, then its id's 20 bytes. */
export function treeBytes(entries: [mode: string, name: string, id: string][]): Uint8Array {
  return new Uint8Array(entries.flatMap(([mode, name, entry]) => [
    ...bytes(`${mode} ${name}\0`), ...Uint8Array.from(entry.match(/../g)!, (pair) => parseInt(pair, 16)),
  ]));
}
