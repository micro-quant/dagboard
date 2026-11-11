// Highcharts, which only the multi-user edition draws with, under its licence. The
// default widgets draw with Apache ECharts and Lightweight Charts, and the single-user app ships no
// Highcharts: the Highcharts widgets are multi-user's, in multiuser/extensions/highcharts, and reach
// studio as microQuant's Highcharts extension where an org installed it. The boundary
// and manifest checks keep Highcharts out of common/ and singleuser/.

/**
 * Highcharts' npm packages, and its React component, which is no use without it. A name ending in /
 * covers a whole scope.
 */
export const highchartsPackages = ['highcharts', 'highcharts-react-official', '@highcharts/'];

/** Multi-user's package of the Highcharts widgets, which only the Highcharts extension's packages bundle. */
export const highchartsWidgets = '@microquant/widgets-highcharts';

/**
 * Whether name is one of Highcharts' packages, or the package of its widgets.
 * @param {string} name
 */
export function isHighcharts(name) {
  return (
    name === highchartsWidgets ||
    highchartsPackages.some((n) => (n.endsWith('/') ? name.startsWith(n) : name === n))
  );
}
