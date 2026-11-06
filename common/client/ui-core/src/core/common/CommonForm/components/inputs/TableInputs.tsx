import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { cleanSeriesData } from '@microquant/model/dashboards/utils/timeseries-util';
import { CustomTableCreatorInput } from '@microquant/ui-kit/core/custom/CustomTableCreator/CustomTableCreatorInput.tsx';
import {
  fromTableType,
  toTableType,
} from '@microquant/widgets/shared/utils/table-converter.ts';

import type { RenderInput } from './field-input-types.ts';

// Tables: a series is a table of an index and one value column, whose type is the field's

export const seriesTable: RenderInput = ({
  field,
  value,
  defaultValue,
  common,
  sectionsDefaultClosed,
  tableProps,
  onChange,
}) => {
  const table: TableType = (value as TableType) ?? defaultValue;
  const { data, columns } = fromTableType(cleanSeriesData(table));
  return (
    <CustomTableCreatorInput
      {...common}
      data={data}
      variant="time-series"
      columns={columns}
      defaultIsOpen={!sectionsDefaultClosed}
      {...tableProps}
      onDataChange={(newData) => onChange(toTableType({ data: newData, columns }))}
      onColumnsChange={(newColumns) => {
        onChange(toTableType({ data, columns: newColumns }));
      }}
      columnOptions={{
        firstValueColForcedDataType: field.type === 'unknown' ? undefined : field.type,
      }}
    />
  );
};

export const dataframeTable: RenderInput = ({
  value,
  defaultValue,
  common,
  sectionsDefaultClosed,
  tableProps,
  onChange,
}) => {
  const table: TableType = (value as TableType) ?? defaultValue;
  const { data, columns } = fromTableType(table);
  return (
    <CustomTableCreatorInput
      {...common}
      variant="data-frame"
      data={data}
      columns={columns}
      defaultIsOpen={!sectionsDefaultClosed}
      {...tableProps}
      onDataChange={(newData) => onChange(toTableType({ data: newData, columns }))}
      onColumnsChange={(newColumns) => {
        onChange(toTableType({ data, columns: newColumns }));
      }}
    />
  );
};
