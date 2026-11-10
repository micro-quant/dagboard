import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import {
  type ArrayJson,
  type DimensionJson,
  ValueSchema,
  type ValueJson,
} from '@microquant/contracts/shared/wire_types';
import { ScalarTypeSchema, type ScalarTypeJson } from '@microquant/contracts/shared/type_system';
import { describe, expect, test } from 'vitest';

import type {
  NamedVariable,
  TableType,
} from '../../../dashboards/types/LatestWidgetConfig.ts';
import { fromDataType } from '../../../dashboards/utils/converters/data-type-converter.ts';
import {
  fromWireTypesValue,
  toWireTypesValue,
} from './wire-types-value-converter.ts';

describe('converters/wire-types-value-converter', () => {
  test('should default empty array', () => {
    //given
    const value: NamedVariable = {
      name: 'Selected Range',
      type: 'float',
      container: 'series',
      value: [],
    };

    //when
    const result = toWireTypesValue(value);
    //then
    expect(result).toStrictEqual({
      series: {
        index: { dimensions: [] },
        values: { floats: { items: [] }, masked: {} },
        sparse: [],
      },
    });
  });

  test('reads doubles wherever it reads floats', () => {
    // 0.1 as a 64-bit float, which floats would round to 0.10000000149011612
    const doubles = { doubles: { items: [0.1, 'NaN' as unknown as number] } };
    expect(fromWireTypesValue({ series: { values: doubles } }, {})).toEqual({
      container: 'array',
      type: 'float',
      value: [0.1, 'NaN'],
    });
    expect(
      fromWireTypesValue(
        {
          series: {
            index: {
              dimensions: [{ name: 'x', size: 2, values: doubles }],
            },
            values: doubles,
          },
        },
        {}
      )
    ).toEqual({
      container: 'series',
      type: 'float',
      value: [
        { name: 'x', type: 'float', values: [0.1, 'NaN'], isIndex: true },
        { name: '', type: 'float', values: [0.1, 'NaN'] },
      ],
    });
    expect(
      fromWireTypesValue(
        {
          dataframe: {
            rowsIndex: {
              dimensions: [
                {
                  name: 'k',
                  size: 2,
                  values: { strings: { items: ['a', 'b'] } },
                },
              ],
            },
            colsIndex: {
              dimensions: [
                { size: 2, values: { strings: { items: ['d', 'f'] } } },
              ],
            },
            arrays: [doubles, { floats: { items: [1.5, 2.5] } }],
          },
        },
        {}
      )
    ).toEqual({
      container: 'dataframe',
      type: 'unknown',
      value: [
        { name: 'k', type: 'str', values: ['a', 'b'], isIndex: true },
        { name: 'd', type: 'float', values: [0.1, 'NaN'] },
        { name: 'f', type: 'float', values: [1.5, 2.5] },
      ],
    });
  });

  test('gives each element the null mask marks null', () => {
    expect(
      fromWireTypesValue(
        {
          series: {
            values: { strings: { items: ['a', ''] }, masked: { 1: 'NULL' } },
          },
        },
        {}
      )
    ).toEqual({ container: 'array', type: 'str', value: ['a', null] });
    // MISSING reads as NULL, and a key past the items is ignored
    expect(
      fromWireTypesValue(
        {
          series: {
            index: {
              dimensions: [
                {
                  name: 'k',
                  size: 2,
                  values: {
                    strings: { items: ['', 'b'] },
                    masked: { 0: 'NULL' },
                  },
                },
              ],
            },
            values: {
              ints: { items: ['1', '0'] },
              masked: { 1: 'MISSING', 5: 'NULL' },
            },
          },
        },
        {}
      )
    ).toEqual({
      container: 'series',
      type: 'int',
      value: [
        { name: 'k', type: 'str', values: [null, 'b'], isIndex: true },
        { name: '', type: 'int', values: [1, null] },
      ],
    });
    expect(
      fromWireTypesValue(
        {
          dataframe: {
            rowsIndex: {
              dimensions: [
                { name: 'k', size: 2, values: { ints: { items: ['1', '2'] } } },
              ],
            },
            colsIndex: {
              dimensions: [
                { size: 3, values: { strings: { items: ['f', 'b', 't'] } } },
              ],
            },
            arrays: [
              {
                doubles: { items: [0.1, 'NaN' as unknown as number] },
                masked: { 1: 'NULL' },
              },
              { bools: { items: [false, true] }, masked: { 0: 'NULL' } },
              {
                timestamps: {
                  items: ['1970-01-01T00:00:00Z', '2024-01-02T00:00:00Z'],
                },
                masked: { 0: 'NULL' },
              },
            ],
          },
        },
        {}
      )
    ).toEqual({
      container: 'dataframe',
      type: 'unknown',
      value: [
        { name: 'k', type: 'int', values: [1, 2], isIndex: true },
        { name: 'f', type: 'float', values: [0.1, null] },
        { name: 'b', type: 'bool', values: [null, true] },
        { name: 't', type: 'date', values: [null, new Date('2024-01-02')] },
      ],
    });
  });

  test('writes null elements into the null mask, so they come back', () => {
    const series: NamedVariable = {
      name: 'Selected Values',
      type: 'int',
      container: 'series',
      value: [
        {
          name: 'k',
          type: 'date',
          values: [new Date('2024-01-02'), null],
          isIndex: true,
        },
        { name: '', type: 'int', values: [null, 7] },
      ],
    };
    const wire = toWireTypesValue(series);
    expect(wire).toStrictEqual({
      series: {
        values: { ints: { items: ['0', '7'] }, masked: { 0: 'NULL' } },
        sparse: [],
        index: {
          dimensions: [
            {
              name: 'k',
              size: 2,
              values: {
                timestamps: {
                  items: ['2024-01-02T00:00:00Z', '1970-01-01T00:00:00Z'],
                },
                masked: { 1: 'NULL' },
              },
            },
          ],
        },
      },
    });
    expect(fromWireTypesValue(wire, {})).toEqual({
      container: 'series',
      type: 'int',
      value: series.value,
    });

    const dataframe: NamedVariable = {
      name: 'Selected Rows',
      type: 'unknown',
      container: 'dataframe',
      value: [
        { name: 'k', type: 'str', values: ['a', 'b'], isIndex: true },
        { name: 'f', type: 'float', values: [1.5, null] },
        { name: 's', type: 'str', values: [null, 'y'] },
        { name: 'b', type: 'bool', values: [true, null] },
        { name: 't', type: 'date', values: [null, new Date('2024-01-02')] },
      ],
    };
    const arrays = toWireTypesValue(dataframe).dataframe!.arrays;
    expect(arrays).toStrictEqual([
      { floats: { items: [1.5, 'NaN'] }, masked: { 1: 'NULL' } },
      { strings: { items: ['', 'y'] }, masked: { 0: 'NULL' } },
      { bools: { items: [true, false] }, masked: { 1: 'NULL' } },
      {
        timestamps: { items: ['1970-01-01T00:00:00Z', '2024-01-02T00:00:00Z'] },
        masked: { 0: 'NULL' },
      },
    ]);
    expect(fromWireTypesValue(toWireTypesValue(dataframe), {}).value).toEqual(
      dataframe.value
    );

    const array: NamedVariable = {
      name: 'Selected',
      type: 'str',
      container: 'array',
      value: ['a', null as unknown as string],
    };
    expect(toWireTypesValue(array).series!.values).toStrictEqual({
      strings: { items: ['a', ''] },
      masked: { 1: 'NULL' },
    });
  });

  test('reads arrays and series of bools and of timestamps, with their nulls', () => {
    const index = { dimensions: [{ name: '', size: 2, values: { ints: { items: ['0', '1'] } } }] };
    const rangeIndex = { name: '', type: 'int', values: [0, 1], isIndex: true };
    const day = new Date('2024-01-02T00:00:00Z');
    const bools: ArrayJson = { bools: { items: [true, false] }, masked: { 1: 'NULL' } };
    const timestamps: ArrayJson = {
      timestamps: { items: ['2024-01-02T00:00:00Z', '1970-01-01T00:00:00Z'] },
      masked: { 1: 'NULL' },
    };

    expect(fromWireTypesValue({ series: { values: bools } }, { series: { values: 'BOOL', container: 'LIST' } })).toEqual({
      container: 'array',
      type: 'bool',
      value: [true, null],
    });
    expect(fromWireTypesValue({ series: { values: timestamps } }, { series: { values: 'DATE', container: 'LIST' } })).toEqual({
      container: 'array',
      type: 'date',
      value: [day, null],
    });
    expect(
      fromWireTypesValue({ series: { values: timestamps } }, { series: { values: 'DATETIME', container: 'LIST' } }).type
    ).toBe('datetime');
    expect(fromWireTypesValue({ series: { values: bools, index } }, { series: { values: 'BOOL' } })).toEqual({
      container: 'series',
      type: 'bool',
      value: [rangeIndex, { name: '', type: 'bool', values: [true, null] }],
    });
    expect(fromWireTypesValue({ series: { values: timestamps, index } }, { series: { values: 'TIMESTAMP' } })).toEqual({
      container: 'series',
      type: 'datetime',
      value: [rangeIndex, { name: '', type: 'datetime', values: [day, null] }],
    });
  });

  test('lists and series of every time type the slots read as datetimes read as datetimes', () => {
    const index = { dimensions: [{ name: '', size: 1, values: { ints: { items: ['0'] } } }] };
    const timestamps: ArrayJson = { timestamps: { items: ['2024-03-01T12:30:00Z'] } };
    // Every scalar type of the contract, so that a time type added to it is checked too
    const times = ScalarTypeSchema.values
      .map(({ name }) => name as ScalarTypeJson)
      .filter((name) => fromDataType({ scalar: name }).type === 'datetime');
    expect(times).toEqual(expect.arrayContaining(['TIMESTAMP', 'DATETIME', 'DATETIME64', 'EPOCH', 'ISO8601']));
    for (const values of times) {
      expect(fromWireTypesValue({ series: { values: timestamps } }, { series: { values, container: 'LIST' } }).type).toBe(
        'datetime'
      );
      expect(fromWireTypesValue({ series: { values: timestamps, index } }, { series: { values } }).type).toBe('datetime');
      expect(fromWireTypesValue({ series: { values: {} } }, { series: { values, container: 'LIST' } })).toEqual({
        container: 'array',
        type: 'datetime',
        value: [],
      });
    }
  });

  test('arrays of bools and of times read back as they are written', () => {
    const arrays: NamedVariable[] = [
      { name: 'flags', type: 'bool', container: 'array', value: [true, false] },
      { name: 'days', type: 'date', container: 'array', value: [new Date('2020-02-29T00:00:00Z')] },
      { name: 'times', type: 'datetime', container: 'array', value: [new Date('2020-02-29T01:02:03Z')] },
    ];
    for (const array of arrays) {
      const dataType = { series: { values: array.type === 'bool' ? 'BOOL' : array.type === 'date' ? 'DATE' : 'DATETIME', container: 'LIST' } } as const;
      expect(fromWireTypesValue(toWireTypesValue(array), dataType)).toEqual({
        container: 'array',
        type: array.type,
        value: array.value,
      });
    }
  });

  test('writes None in any container, as a brick input that defaults to it reads back', () => {
    const containers: Omit<NamedVariable, 'value'>[] = [
      { name: 'path', type: 'str', container: 'scalar' },
      { name: 'columns', type: 'str', container: 'array' },
      { name: 'weights', type: 'float', container: 'series' },
      { name: 'df', type: 'unknown', container: 'dataframe' },
      { name: 'params', type: 'str', container: 'scalarmap' },
      { name: 'tags', type: 'str', container: 'multimap' },
    ];
    for (const slot of containers) {
      expect(
        toWireTypesValue({ ...slot, value: null } as NamedVariable)
      ).toStrictEqual({ none: {} });
    }
  });

  test('a bytes column of files crosses the wire both ways, in a table or a series, missing files as null', () => {
    const png = { typeRef: 'image/png', value: 'iVBORw==' };
    const pdf = { typeRef: 'application/pdf', value: 'JVBERi0x' };
    // as the wire carries it: JSON, as the app sends a value and reads one back
    const overTheWire = (value: NamedVariable) =>
      fromWireTypesValue(
        JSON.parse(JSON.stringify(toWireTypesValue(value))) as ValueJson,
        {}
      );
    const table: TableType = [
      { name: 'name', type: 'str', values: ['Acme', 'Bolt', 'Crane'] },
      { name: 'logo', type: 'bytes', values: [png, null, pdf] },
    ];
    expect(
      overTheWire({ name: 'df', type: 'unknown', container: 'dataframe', value: table })
        .value
    ).toEqual(table);
    const files: TableType = [
      { name: 'k', type: 'str', values: ['a', 'b'], isIndex: true },
      { name: '', type: 'bytes', values: [pdf, null] },
    ];
    expect(
      overTheWire({ name: 's', type: 'bytes', container: 'series', value: files })
    ).toEqual({ container: 'series', type: 'bytes', value: files });
    // a series of no files
    expect(
      toWireTypesValue({ name: 's', type: 'bytes', container: 'series', value: [] })
    ).toMatchObject({ series: { values: { bytes: { items: [] } } } });
    // a bytes array, the missing file masked, which protobuf reads
    const sent = toWireTypesValue({
      name: 'df',
      type: 'unknown',
      container: 'dataframe',
      value: table,
    });
    expect(sent.dataframe?.arrays?.[1]).toEqual({
      bytes: { items: [png, { typeRef: '', value: '' }, pdf] },
      masked: { 1: 'NULL' },
    });
    expect(() => fromJson(ValueSchema, sent as JsonValue)).not.toThrow();
  });

  describe('writes values protobuf JSON can read', () => {
    // As the monoserver reads a body: protobuf-es's fromJson, which refuses NaN and the infinities as numbers
    const decode = (value: NamedVariable) =>
      fromJson(ValueSchema, toWireTypesValue(value) as JsonValue);
    const specials = [NaN, Infinity, -Infinity];

    test("a number field cleared to '' sends a float as NaN and an int as no value, not 0 or an int of ''", () => {
      const scalar = (type: 'int' | 'float', value: unknown) =>
        decode({ name: 'n', type, container: 'scalar', value } as NamedVariable);
      expect(scalar('float', '')).toMatchObject({ union: { case: 'scalar', value: { union: { case: 'float', value: NaN } } } });
      expect(scalar('int', '')).toMatchObject({ union: { case: 'none' } });
      // a value stays as it is, 0 among them
      expect(scalar('float', 0)).toMatchObject({ union: { case: 'scalar', value: { union: { case: 'float', value: 0 } } } });
      expect(scalar('int', 0)).toMatchObject({ union: { case: 'scalar', value: { union: { case: 'int', value: '0' } } } });
      for (const container of ['scalarmap', 'multimap'] as const) {
        const value = decode({ name: 'w', type: 'float', container, value: [['a', '']] } as NamedVariable);
        expect(value).toMatchObject({ union: { value: { union: { value: { items: [{ name: 'a', value: NaN }] } } } } });
      }
    });

    test('a map of floats sends 0 as 0, a missing float as NaN, and the specials', () => {
      for (const container of ['scalarmap', 'multimap'] as const) {
        const value = decode({
          name: 'w',
          type: 'float',
          container,
          value: [
            ['a', 0],
            ['b', 1.5],
            ['c', null],
            ['d', Infinity],
            ['e', -Infinity],
            ['f', NaN],
          ],
        } as NamedVariable);
        expect(value.union.case).toBe('multimap');
        const multimap = value.union.value as {
          union: { value: { items: { name: string; value: number }[] } };
        };
        expect(
          multimap.union.value.items.map((it) => [it.name, it.value])
        ).toEqual([
          ['a', 0],
          ['b', 1.5],
          ['c', NaN],
          ['d', Infinity],
          ['e', -Infinity],
          ['f', NaN],
        ]);
      }
    });

    test('a map of dates sends a missing date with no value, which reads back as null', () => {
      for (const container of ['scalarmap', 'multimap'] as const) {
        const day = new Date('2024-05-01T00:00:00Z');
        const named = {
          name: 'd',
          type: 'datetime',
          container,
          value: [
            ['a', day],
            ['b', null],
          ],
        } as NamedVariable;
        const value = decode(named);
        const items = (
          value.union.value as {
            union: { value: { items: { name: string; value?: unknown }[] } };
          }
        ).union.value.items;
        expect(items.map((it) => [it.name, it.value === undefined])).toEqual([
          ['a', false],
          ['b', true],
        ]);
        const dataType = {
          multimap: {
            container: container === 'scalarmap' ? 'MAP' : 'MULTIMAP',
          },
        } as const;
        expect(
          fromWireTypesValue(toWireTypesValue(named), dataType).value
        ).toEqual([
          ['a', day],
          ['b', null],
        ]);
      }
    });

    test('a float 0 in a map reads back as 0', () => {
      const named = {
        name: 'w',
        type: 'float',
        container: 'scalarmap',
        value: [['a', 0]],
      } as NamedVariable;
      expect(
        fromWireTypesValue(toWireTypesValue(named), {
          multimap: { container: 'MAP' },
        }).value
      ).toEqual([['a', 0]]);
    });

    test('NaN and the infinities in a scalar, a list, a series, a dataframe and an index', () => {
      for (const special of specials) {
        expect(
          decode({
            name: 'x',
            type: 'float',
            container: 'scalar',
            value: special,
          }).union.value
        ).toEqual(
          expect.objectContaining({ union: { case: 'float', value: special } })
        );
      }
      const list = decode({
        name: 'x',
        type: 'float',
        container: 'array',
        value: [1, ...specials],
      } as NamedVariable);
      const column = { type: 'float' as const, values: [1, ...specials] };
      const series = decode({
        name: 's',
        type: 'float',
        container: 'series',
        value: [
          { name: 'i', ...column, isIndex: true },
          { name: '', ...column },
        ],
      } as NamedVariable);
      const dataframe = decode({
        name: 'df',
        type: 'unknown',
        container: 'dataframe',
        value: [
          { name: 'i', ...column, isIndex: true },
          { name: 'a', ...column },
        ],
      } as NamedVariable);
      // Each container's floats read back as written
      const floats = (
        array: { union: { value: { items: number[] } } } | undefined
      ) => array!.union.value.items;
      const s = series.union.value as unknown as {
        values: { union: { value: { items: number[] } } };
        index: {
          dimensions: { values: { union: { value: { items: number[] } } } }[];
        };
      };
      expect(floats((list.union.value as unknown as typeof s).values)).toEqual([
        1,
        ...specials,
      ]);
      expect(floats(s.values)).toEqual([1, ...specials]);
      expect(floats(s.index.dimensions[0]!.values)).toEqual([1, ...specials]);
      const df = dataframe.union.value as unknown as {
        arrays: { union: { value: { items: number[] } } }[];
        rowsIndex: typeof s.index;
      };
      expect(floats(df.arrays[0])).toEqual([1, ...specials]);
      expect(floats(df.rowsIndex.dimensions[0]!.values)).toEqual([
        1,
        ...specials,
      ]);
    });
  });

  describe('sends a table index that matches its rows', () => {
    const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
    const dataframe = (value: TableType): NamedVariable => ({
      name: 'x',
      type: 'float',
      container: 'dataframe',
      value,
    });

    test('a ticker then date index', () => {
      const value: TableType = [
        {
          name: 'ticker',
          type: 'str',
          isIndex: true,
          values: ['AAPL', 'AAPL', 'MSFT', 'MSFT'],
        },
        {
          name: 'date',
          type: 'date',
          isIndex: true,
          values: [
            d('2024-01-01'),
            d('2024-01-02'),
            d('2024-01-01'),
            d('2024-01-02'),
          ],
        },
        { name: 'px', type: 'float', values: [1, 2, 3, 4] },
      ];
      const wire = toWireTypesValue(dataframe(value));
      expect(
        wire.dataframe!.rowsIndex!.dimensions!.map((dim) => dim.size)
      ).toEqual([2, 2]);
      expect(
        wire.dataframe!.rowsIndex!.dimensions![1]!.values!.timestamps!.items
      ).toHaveLength(2);
      expect(fromWireTypesValue(wire, {}).value).toEqual(value);
    });

    test('a full product in another row order, with each row kept with its index', () => {
      const wire = toWireTypesValue(
        dataframe([
          {
            name: 'k',
            type: 'str',
            isIndex: true,
            values: ['a', 'a', 'b', 'b'],
          },
          {
            name: 'j',
            type: 'str',
            isIndex: true,
            values: ['y', 'x', 'x', 'y'],
          },
          { name: 'px', type: 'float', values: [1, 2, 3, 4] },
        ])
      );
      expect(fromWireTypesValue(wire, {}).value).toEqual([
        { name: 'k', type: 'str', isIndex: true, values: ['a', 'a', 'b', 'b'] },
        { name: 'j', type: 'str', isIndex: true, values: ['y', 'x', 'y', 'x'] },
        { name: 'px', type: 'float', values: [1, 2, 4, 3] },
      ]);
    });

    test('a single level with repeated labels keeps every label', () => {
      const value: TableType = [
        { name: 'k', type: 'str', isIndex: true, values: ['a', 'b', 'a', 'b'] },
        { name: 'px', type: 'float', values: [1, 2, 3, 4] },
      ];
      const wire = toWireTypesValue(dataframe(value));
      expect(wire.dataframe!.rowsIndex!.dimensions).toStrictEqual([
        {
          name: 'k',
          size: 4,
          values: { strings: { items: ['a', 'b', 'a', 'b'] }, masked: {} },
        },
      ]);
      expect(fromWireTypesValue(wire, {}).value).toEqual(value);

      const series = toWireTypesValue({
        name: 'w',
        type: 'float',
        container: 'series',
        value: [
          { name: 'k', type: 'int', isIndex: true, values: [7, 7, 7] },
          { name: '', type: 'float', values: [1, 2, 3] },
        ],
      });
      expect(series.series!.index!.dimensions![0]!.size).toBe(3);
      expect(series.series!.index!.dimensions![0]!.values!.ints!.items).toEqual(
        ['7', '7', '7']
      );
    });

    test('a series indexed by two levels in another row order', () => {
      const value: TableType = [
        {
          name: 'ticker',
          type: 'str',
          isIndex: true,
          values: ['MSFT', 'AAPL', 'MSFT', 'AAPL'],
        },
        {
          name: 'date',
          type: 'date',
          isIndex: true,
          values: [
            d('2024-01-02'),
            d('2024-01-02'),
            d('2024-01-01'),
            d('2024-01-01'),
          ],
        },
        { name: '', type: 'float', values: [4, 2, 3, 1] },
      ];
      const wire = toWireTypesValue({
        name: 'w',
        type: 'float',
        container: 'series',
        value,
      });
      expect(fromWireTypesValue(wire, {}).value).toEqual([
        {
          name: 'ticker',
          type: 'str',
          isIndex: true,
          values: ['MSFT', 'MSFT', 'AAPL', 'AAPL'],
        },
        {
          name: 'date',
          type: 'date',
          isIndex: true,
          values: [
            d('2024-01-02'),
            d('2024-01-01'),
            d('2024-01-02'),
            d('2024-01-01'),
          ],
        },
        { name: '', type: 'float', values: [4, 3, 2, 1] },
      ]);
    });

    test('refuses a multi-level index that is not a full product, and says why', () => {
      expect(() =>
        toWireTypesValue(
          dataframe([
            { name: 'k', type: 'str', isIndex: true, values: ['a', 'a', 'b'] },
            { name: 'j', type: 'str', isIndex: true, values: ['x', 'y', 'x'] },
            { name: 'px', type: 'float', values: [1, 2, 3] },
          ])
        )
      ).toThrow(
        /every combination of its levels' values once: it has 3 rows, and its levels' values make 4 combinations \(2 k × 2 j\)/
      );
      expect(() =>
        toWireTypesValue(
          dataframe([
            {
              name: 'k',
              type: 'str',
              isIndex: true,
              values: ['a', 'a', 'b', 'a'],
            },
            {
              name: 'j',
              type: 'str',
              isIndex: true,
              values: ['x', 'y', 'x', 'x'],
            },
            { name: 'px', type: 'float', values: [1, 2, 3, 4] },
          ])
        )
      ).toThrow('The index repeats the row (a, x).');
    });
  });

  describe("names a table's columns by labels of any type", () => {
    // Each as the Python bridge sends it, read through the monoserver's gateway JSON, which
    // writes a dimension sent by its size alone with null values
    const sizeOnly = (size: number) =>
      ({ name: '', size, values: null }) as unknown as DimensionJson;
    const frame = (
      colsIndex: DimensionJson[],
      arrays: ArrayJson[],
      rowsIndex: DimensionJson[] = [sizeOnly(1)]
    ): ValueJson =>
      ({
        dataframe: {
          rowsIndex: { dimensions: rowsIndex },
          colsIndex: { dimensions: colsIndex },
          arrays,
          sparse: [],
        },
      }) as ValueJson;
    const names = (value: ValueJson) =>
      (fromWireTypesValue(value, {}).value as TableType).map((col) => col.name);
    const one: ArrayJson = { floats: { items: [1] }, masked: {} };

    test('a pivot by year, whose labels are ints', () => {
      const value = frame(
        [{ name: '', size: 2, values: { ints: { items: ['2022', '2023'] }, masked: {} } }],
        [one, one]
      );
      expect(names(value)).toEqual(['2022', '2023']);
    });

    test('dates, written the same in every locale, since settings keep columns by name', () => {
      const value = frame(
        [
          {
            name: '',
            size: 2,
            values: {
              timestamps: { items: ['2024-01-01T00:00:00Z', '2024-01-02T12:30:00Z'] },
              masked: {},
            },
          },
        ],
        [one, one]
      );
      expect(names(value)).toEqual(['2024-01-01', '2024-01-02 12:30:00']);
    });

    test('floats, bools and a missing label', () => {
      expect(
        names(frame([{ name: '', size: 2, values: { floats: { items: [0.5, 1.5] } } }], [one, one]))
      ).toEqual(['0.5', '1.5']);
      expect(
        names(frame([{ name: '', size: 2, values: { bools: { items: [true, false] } } }], [one, one]))
      ).toEqual(['True', 'False']);
      expect(
        names(
          frame(
            [{ name: '', size: 2, values: { strings: { items: ['a', ''] }, masked: { 1: 'NULL' } } }],
            [one, one]
          )
        )
      ).toEqual(['a', '']);
    });

    test('columns sent by their size alone are 0, 1, …, as pandas names them', () => {
      expect(names(frame([sizeOnly(3)], [one, one, one]))).toEqual([
        '0',
        '1',
        '2',
      ]);
      // but pd.DataFrame([1, 2, 3])'s one column stays unnamed, as a series' values are
      expect(names(frame([sizeOnly(1)], [one]))).toEqual(['']);
      expect(names(frame([], [one, one]))).toEqual(['0', '1']);
    });

    test('two levels, named from each level in product order', () => {
      // df.groupby('k').agg({'a': ['sum', 'mean'], 'b': ['sum', 'mean']})
      const value = frame(
        [
          { name: '', size: 2, values: { strings: { items: ['a', 'b'] } } },
          { name: '', size: 2, values: { strings: { items: ['sum', 'mean'] } } },
        ],
        [one, one, one, one]
      );
      expect(names(value)).toEqual(['a sum', 'a mean', 'b sum', 'b mean']);
    });

    test('a bool row index is read as the other index types are', () => {
      const value = frame(
        [{ name: '', size: 1, values: { strings: { items: ['v'] } } }],
        [{ ints: { items: ['1', '2'] }, masked: {} }],
        [{ name: 'flag', size: 2, values: { bools: { items: [true, false] }, masked: {} } }]
      );
      expect(fromWireTypesValue(value, {}).value).toEqual([
        { name: 'flag', type: 'bool', values: [true, false], isIndex: true },
        { name: 'v', type: 'int', values: [1, 2] },
      ]);
    });

    test('a row level sent by its size alone, among others, is labelled 0, 1, …', () => {
      const value = frame(
        [{ name: '', size: 1, values: { strings: { items: ['v'] } } }],
        [{ floats: { items: [1, 2, 3, 4] }, masked: {} }],
        [
          { name: 'k', size: 2, values: { strings: { items: ['a', 'b'] } } },
          sizeOnly(2),
        ]
      );
      expect(fromWireTypesValue(value, {}).value).toEqual([
        { name: 'k', type: 'str', values: ['a', 'a', 'b', 'b'], isIndex: true },
        { name: '', type: 'int', values: [0, 1, 0, 1], isIndex: true },
        { name: 'v', type: 'float', values: [1, 2, 3, 4] },
      ]);
    });
  });

  describe('maps and empty values with no declared container', () => {
    const pairs: ValueJson = {
      multimap: {
        floats: {
          items: [
            { name: 'a', value: 1 },
            { name: 'a', value: 2 },
          ],
        },
      },
    };

    test('a multimap whose output declares no container reads by its names', () => {
      // as an untyped brick's list of (name, value) pairs, or an output with no spec
      expect(fromWireTypesValue(pairs, {})).toEqual({
        type: 'float',
        container: 'multimap',
        value: [
          ['a', 1],
          ['a', 2],
        ],
      });
      expect(
        fromWireTypesValue(pairs, { series: { container: 'LIST' } })
      ).toMatchObject({ container: 'multimap' });
      expect(
        fromWireTypesValue(
          { multimap: { strings: { items: [{ name: 'a', value: 'x' }] } } },
          {}
        )
      ).toEqual({ type: 'str', container: 'scalarmap', value: [['a', 'x']] });
    });

    test('a declared container still decides', () => {
      expect(
        fromWireTypesValue(pairs, { multimap: { container: 'MAP' } })
      ).toMatchObject({ container: 'scalarmap' });
    });

    test('an empty map reads as an empty map', () => {
      for (const multimap of [{}, { strings: {} }, { floats: { items: [] } }]) {
        const read = fromWireTypesValue({ multimap }, {
          multimap: { container: 'MAP' },
        });
        expect(read.container).toBe('scalarmap');
        expect(read.value).toEqual([]);
      }
      expect(
        fromWireTypesValue({ multimap: {} }, {
          multimap: { container: 'MULTIMAP' },
        })
      ).toEqual({ type: 'str', container: 'multimap', value: [] });
    });

    test('a missing or empty value reads as none', () => {
      const none = { container: 'scalar', type: 'unknown', value: null };
      expect(fromWireTypesValue(undefined, {})).toEqual(none);
      expect(fromWireTypesValue({}, { multimap: { container: 'MAP' } })).toEqual(
        none
      );
    });

    test('an empty list reads as an empty array of its declared type', () => {
      const empty: ValueJson = { series: { values: {} } };
      expect(fromWireTypesValue(empty, {})).toEqual({
        container: 'array',
        type: 'float',
        value: [],
      });
      expect(
        fromWireTypesValue(empty, {
          series: { values: 'STRING', container: 'LIST' },
        })
      ).toEqual({ container: 'array', type: 'str', value: [] });
    });
  });
});
