// Tables as the Table Creator edits them and as the charts draw them.
//
// Its parts are in table-converter/ beside it: the Table Creator's state as a table and back
// (creator.ts), a table's rows (rows.ts), what the pie, sunburst and tree map share (chart-input.ts),
// and each chart's points: the pie's (pie.ts), the sunburst's (sunburst.ts), the tree map's
// (tree-map.ts) and the network graph's nodes and arcs (network-graph.ts).
export { fromTableType, toTableType } from './table-converter/creator.ts';
export {
  tableTypeArcsToNetworkGraphData,
  tableTypeNodesToNetworkGraphData,
} from './table-converter/network-graph.ts';
export { tableTypeToPieChartData } from './table-converter/pie.ts';
export { filterTableTypeByIndexes } from './table-converter/rows.ts';
export { tableTypeToSunburstDataAndLevels } from './table-converter/sunburst.ts';
export {
  type NestedData,
  tableTypeToTreeMapDataAndLevels,
} from './table-converter/tree-map.ts';
