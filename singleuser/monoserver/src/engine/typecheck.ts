// Slot type compatibility, from dagger's dagengine/pbutils.go.

import { create } from '@bufbuild/protobuf';
import { DataTypeSchema, ScalarType, type DataType } from '@microquant/contracts/shared/type_system';
import type { MultiMap, Scalar, Value, Array as WireArray } from '@microquant/contracts/shared/wire_types';

// Scalar types in one group are compatible with each other.
const scalarGroups = new Map<number, number>([
  [ScalarType.FLOAT, 1], [ScalarType.INT, 1],
  [ScalarType.STRING, 2], [ScalarType.URL, 2],
  [ScalarType.BOOL, 3],
  [ScalarType.TIMESTAMP, 4], [ScalarType.DATETIME, 4], [ScalarType.DATE, 4],
  [ScalarType.BYTES, 5],
]);

// The scalar type of each member of the Scalar, Array and MultiMap oneofs
const memberTypes: Record<string, ScalarType> = {
  float: ScalarType.FLOAT, floats: ScalarType.FLOAT, doubles: ScalarType.FLOAT,
  string: ScalarType.STRING, strings: ScalarType.STRING,
  int: ScalarType.INT, ints: ScalarType.INT,
  bool: ScalarType.BOOL, bools: ScalarType.BOOL,
  timestamp: ScalarType.TIMESTAMP, timestamps: ScalarType.TIMESTAMP,
  bytes: ScalarType.BYTES,
};

const memberType = (msg: Scalar | WireArray | MultiMap | undefined): ScalarType =>
  memberTypes[msg?.union.case ?? ''] ?? ScalarType.UNKNOWN;

// The data type of a value, or undefined when the value has no member set.
export function valueDataType(v: Value | undefined): DataType | undefined {
  const union = v?.union;
  switch (union?.case) {
    case 'scalar':
      return create(DataTypeSchema, { union: { case: 'scalar', value: memberType(union.value) } });
    case 'series':
      return create(DataTypeSchema, { union: { case: 'series', value: { values: memberType(union.value.values) } } });
    case 'dataframe':
      return create(DataTypeSchema, { union: { case: 'dataframe', value: {} } });
    case 'multimap':
      return create(DataTypeSchema, { union: { case: 'multimap', value: { values: memberType(union.value) } } });
    case 'none':
      return create(DataTypeSchema, { union: { case: 'none', value: {} } });
    case 'error':
      return create(DataTypeSchema, { union: { case: 'error', value: {} } });
    case undefined:
      return undefined;
  }
}

export function compatibleValueDataType(v: Value | undefined, dt: DataType | undefined, optimistic: boolean): boolean {
  const dtv = valueDataType(v);
  return dtv !== undefined && compatibleDataTypes(dtv, dt, optimistic);
}

// The scalar type a data type gives its values when read as the given kind: UNKNOWN for a
// data type of another kind, as Go's getters read it.
function valuesAs(dt: DataType, kind: 'scalar' | 'series' | 'multimap'): ScalarType {
  const union = dt.union;
  switch (union.case) {
    case 'scalar':
      return kind === union.case ? union.value : ScalarType.UNKNOWN;
    case 'series':
    case 'multimap':
      return kind === union.case ? union.value.values : ScalarType.UNKNOWN;
    default:
      return ScalarType.UNKNOWN;
  }
}

// Whether dt1 is compatible with dt2. The check follows dt1's kind and reads dt2 as that
// kind, so a dt2 of another kind reads as UNKNOWN and passes in optimistic mode.
export function compatibleDataTypes(dt1: DataType | undefined, dt2: DataType | undefined, optimistic: boolean): boolean {
  if (dt1?.union.case === undefined || dt2?.union.case === undefined) {
    return optimistic;
  }
  switch (dt1.union.case) {
    case 'scalar':
    case 'series':
    case 'multimap':
      return compatibleScalarTypes(valuesAs(dt1, dt1.union.case), valuesAs(dt2, dt1.union.case), optimistic);
    case 'dataframe':
      return optimistic;
    case 'error':
      return dt2.union.case === 'error';
    case 'none':
      return true;
  }
  return false;
}

function compatibleScalarTypes(st1: ScalarType, st2: ScalarType, optimistic: boolean): boolean {
  if (st1 === ScalarType.UNKNOWN || st2 === ScalarType.UNKNOWN) {
    return optimistic;
  }
  if (st1 === st2) {
    return true;
  }
  const g1 = scalarGroups.get(st1);
  const g2 = scalarGroups.get(st2);
  if (g1 === undefined || g2 === undefined) {
    return optimistic;
  }
  return g1 === g2;
}
