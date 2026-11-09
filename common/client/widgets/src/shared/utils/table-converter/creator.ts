// The Table Creator's state, its columns and its rows by column id, as a table and back.
import type {
  AnyColumnType,
  ScalarType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import type {
  ColumnState,
  TableCreatorState,
} from '@microquant/ui-kit/core/custom/CustomTableCreator/CustomTableCreator.tsx';

// from TableCreatorState to TableType
export const toTableType = ({
  data,
  columns,
}: TableCreatorState): TableType => {
  const table = columns.reduce(
    (acc: TableType, { name, dataType, isIndex, id }) => {
      const newCol: AnyColumnType = {
        name,
        type: dataType as ScalarType,
        isIndex,
        values: data.map((row) => row[id]),
      } as AnyColumnType;
      return [...acc, newCol];
    },
    [] as TableType
  );

  return table;
};

// from TableType to TableCreatorState

export const fromTableType = (table: TableType): TableCreatorState => {
  const columns: ColumnState[] = table.map(
    ({ name, type, isIndex }, index) => ({
      name,
      dataType: type,
      isIndex,
      id: `${name}${type}${index}`,
    })
  );

  const data =
    table[0]?.values.map((_, rowIndex) =>
      table.reduce(
        (acc, { name, type, values }, colIndex) => ({
          ...acc,
          [`${name}${type}${colIndex}`]: values[rowIndex],
        }),
        {}
      )
    ) || [];

  return { columns, data };
};
