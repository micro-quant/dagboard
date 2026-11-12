// The data the app ships: the data files in the wheels this repo builds, which DATA lists, and the
// samples' data, with the Data and Samples sections that credit what isn't made up. The libraries'
// own data files aren't in the build: a workspace reads them from the default sources' repos.
import { SYNTHETIC, type Sample } from '@microquant/samples';
import { RULE } from './text.ts';

/** A data file in a wheel this repo builds: a public dataset, which licenses.txt credits, or data the repo made up. */
type DataFile =
  | { file: string; title: string; source: string; license: string; citation: string }
  | { file: string; madeUp: string };

/** The data files in this repo's wheels, by their path in the wheel. */
export const DATA: DataFile[] = [
  // Not a dataset: the host's copy of the assets' environment.json, which their build writes
  { file: 'pyodide_host_environment.json', madeUp: "The managed Python environment's base and allow-list (build/plan.ts in pyodide-host)" },
];

type Dataset = Extract<DataFile, { source: string }>;
const isDataset = (data: DataFile): data is Dataset => 'source' in data;

/** The Data section, for the public datasets among `files`, or undefined when there are none. */
export function dataSection(files: Set<string>): string | undefined {
  const datasets = DATA.filter(isDataset).filter(({ file }) => files.has(file));
  if (datasets.length === 0) return undefined;
  return datasets
    .map(({ file, title, source, license, citation }) =>
      [RULE, file, RULE, title, `Source: ${source}`, `License: ${license}`, `Cite as: ${citation}`].join('\n'),
    )
    .join('\n\n');
}

/** The Samples section: the data the samples' snapshots hold that isn't made up, with where it's from and its terms. */
export function samplesSection(samples: readonly Sample[]): string | undefined {
  const credited = samples.filter(({ licence }) => licence !== SYNTHETIC);
  if (credited.length === 0) return undefined;
  return credited.map(({ id, credit, licence }) => [RULE, id, RULE, credit, `License: ${licence}`].join('\n')).join('\n\n');
}
