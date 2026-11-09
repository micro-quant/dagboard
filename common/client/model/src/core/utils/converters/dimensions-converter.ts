// Converts between a table's columns and the wire's dimensions. The array helpers the wire-values
// converters share, the index's dimensions in each direction and the column names are in
// dimensions-converter/, and are exported from here.
export { columnNames } from './dimensions-converter/column-names.ts';
export { fromDimensions } from './dimensions-converter/from-dimensions.ts';
export { toIndex } from './dimensions-converter/to-index.ts';
export {
  EPOCH,
  floatItems,
  floatsOf,
  maskNulls,
  NAN,
  toWireFloat,
  unmask,
} from './dimensions-converter/wire-arrays.ts';
