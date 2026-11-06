// One record with named fields, as the Form enters it and the Card shows it. A record
// travels as a one-row table, a dataframe slot's value, which a brick takes as a pandas DataFrame:
// a column for each field, and the record's index columns, if it has any, as its index.
//
// Its parts are in record/ beside it: the fields and their values' types (field.ts), the Fields
// setting and its rules (setting.ts), the fields' columns and a record's fields from a table
// (columns.ts), a field's value, empty or not (value.ts), a record read from and written as a
// one-row table (table.ts), the fields' checks and their messages (checks.ts), and a value as the
// Card shows it (display.ts).
export { fieldError, recordErrors } from './record/checks.ts';
export { recordFields } from './record/columns.ts';
export { formatFieldValue } from './record/display.ts';
export {
  fieldLabel,
  isFile,
  type Field,
  type FieldType,
  type FieldValue,
  type FormRecord,
} from './record/field.ts';
export { FIELDS_SCHEMA, parseFields } from './record/setting.ts';
export { recordTable, rowCount, rowRecord, tableRow } from './record/table.ts';
export { emptyRecord, fieldValue, isEmpty } from './record/value.ts';
