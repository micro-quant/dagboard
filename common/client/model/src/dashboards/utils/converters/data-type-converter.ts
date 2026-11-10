import type {
  DataTypeJson,
  MultiMapContainerTypeJson,
} from '@microquant/contracts/shared/type_system';

import type {
  ContainerType,
  NamedVariable,
} from '../../types/LatestWidgetConfig.ts';
import { fromScalarType, toScalarType } from './scalar-type-converter.ts';

// Compact protojson, as the assistant saves a dagboard, leaves out a field at its default: a
// series' SERIES container, a map's MAP container and UNKNOWN values. A slot with no data type at
// all, such as an R brick's input whose tag names no type, is of unknown type, as an UNKNOWN
// scalar is
export function fromDataType(
  dataType: DataTypeJson | null | undefined
): Omit<NamedVariable, 'name'> {
  if (dataType == undefined) {
    return { type: 'unknown', container: 'scalar' };
  } else if (dataType.scalar != undefined) {
    return { type: fromScalarType(dataType.scalar), container: 'scalar' };
  } else if (dataType.series != undefined) {
    const type = fromScalarType(dataType.series.values ?? 'UNKNOWN');
    switch (dataType.series.container ?? 'SERIES') {
      // An ndarray, as numpy's and R's arrays and matrices are typed, reads as a list: the
      // bridges decode a brick's inputs by the brick's own types
      case 'LIST':
      case 'NDARRAY':
        return { type, container: 'array' };
      case 'SERIES':
        return { type, container: 'series' };
      case 'TIMESERIES':
        // The model has no container for a time series, so one reads as a series, which the widgets
        // show as a table too. Saved, it goes back as a SERIES with no index: keeping it a time
        // series both ways would need a time series container in the model
        return { type, container: 'series' };
    }
  } else if (dataType.multimap != undefined) {
    return {
      type: fromScalarType(dataType.multimap.values ?? 'UNKNOWN'),
      container: fromMultiMapContainerType(
        dataType.multimap.container ?? 'MAP'
      ),
    };
  } else if (dataType.dataframe != undefined) {
    return { type: 'unknown', container: 'dataframe' };
  }
  throw new Error(`Unhandled mapping dataType: ${JSON.stringify(dataType)}`);
}

function fromMultiMapContainerType(
  multiMapContainerType: MultiMapContainerTypeJson
): ContainerType {
  switch (multiMapContainerType) {
    case 'ORDEREDMULTIMAP':
    case 'MULTIMAP':
      return 'multimap';
    case 'ORDEREDMAP':
    case 'MAP':
      return 'scalarmap';
    default:
      throw new Error(
        `Unhandled mapping multiMapContainerType: ${multiMapContainerType}`
      );
  }
}

export function toDataType(namedVariable: NamedVariable): DataTypeJson {
  const { type, container } = namedVariable;

  switch (container) {
    case 'scalar':
      return { scalar: toScalarType(type) };
    case 'series':
      return {
        series: {
          values: toScalarType(type),
          container: 'SERIES',
          index: [],
        },
      };
    case 'array':
      return {
        series: {
          values: toScalarType(type),
          container: 'LIST',
          index: [],
        },
      };
    case 'dataframe':
      return { dataframe: { arrays: [], colsIndex: [], rowsIndex: [] } };
    case 'multimap':
      return {
        multimap: {
          values: toScalarType(type),
          container: 'MULTIMAP',
        },
      };
    case 'scalarmap':
      return {
        multimap: {
          values: toScalarType(type),
          container: 'MAP',
        },
      };
  }
}
