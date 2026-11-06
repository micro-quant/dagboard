// Reading a bundle's JSON with errors that say where: an object's fields, messages in protojson and
// a manifest's search metadata.

import { Code } from '@microquant/contracts/rpc';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { describe, expect, it } from 'vitest';
import { Fields, readMessage, readSearchMetadata } from '../../../src/bundles/format/fields.ts';

describe('Fields', () => {
  it('reads strings and lists, an absent list as empty', () => {
    const fields = new Fields({ id: 'a', items: [1], other: 2 }, 'here');
    expect(fields.string('id')).toBe('a');
    expect(fields.list('items')).toEqual([1]);
    expect(fields.list('none')).toEqual([]);
    expect(fields.value('toString')).toBeUndefined();
  });

  it('refuses what isn\'t an object, a string or a list, saying where', () => {
    expect(() => new Fields([], 'here')).toThrow('here must be a JSON object');
    const fields = new Fields({ id: 1, items: {} }, 'here');
    expect(() => fields.string('id')).toThrow('here: id must be a string');
    expect(() => fields.list('items')).toThrow('here: items must be a list');
  });

  it('checks that a file holds the id the manifest names', () => {
    const fields = new Fields({ id: 'a' }, 'dagboards/a.json');
    expect(() => fields.sameId('a')).not.toThrow();
    expect(() => fields.sameId('b')).toThrow('dagboards/a.json holds "a", and the manifest names it as "b"');
  });
});

describe('readMessage', () => {
  it('reads protojson, an absent message as empty, ignoring unknown fields', () => {
    expect(readMessage(DagboardSchema, { tabs: [{ name: 'Main' }], later: 1 }, 'here').tabs[0].name).toBe('Main');
    expect(readMessage(DagboardSchema, undefined, 'here').tabs).toEqual([]);
  });

  it('refuses what isn\'t the message, saying where', () => {
    expect(() => readMessage(DagboardSchema, { tabs: 1 }, 'here')).toThrow(expect.objectContaining({ code: Code.INVALID_ARGUMENT }));
    expect(() => readMessage(DagboardSchema, { tabs: 1 }, 'here')).toThrow(/^here: /);
  });
});

describe('readSearchMetadata', () => {
  it('reads both maps, absent ones as empty, and no metadata as null', () => {
    expect(readSearchMetadata({ singleValue: { icon: 'x' }, multiValue: { tags: { items: ['a'] } } }, 'here'))
      .toEqual({ singleValue: { icon: 'x' }, multiValue: { tags: { items: ['a'] } } });
    expect(readSearchMetadata({}, 'here')).toEqual({ singleValue: {}, multiValue: {} });
    expect(readSearchMetadata(null, 'here')).toBeNull();
    expect(readSearchMetadata(undefined, 'here')).toBeNull();
  });

  it('refuses maps of the wrong shape, saying which', () => {
    expect(() => readSearchMetadata({ singleValue: [] }, 'here')).toThrow('here.singleValue must be an object');
    expect(() => readSearchMetadata({ singleValue: { icon: 1 } }, 'here')).toThrow('here.singleValue.icon must be a string');
    expect(() => readSearchMetadata({ multiValue: { tags: { items: [1] } } }, 'here')).toThrow('here.multiValue.tags must be {"items": [strings]}');
  });
});
