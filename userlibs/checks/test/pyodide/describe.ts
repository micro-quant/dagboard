// The global setup of the tests on Pyodide: the default sources' repos, read once, so each
// library is described, and kept described, before a test starts the monoserver that reads them.
import { defaultRepos } from '@microquant/monoserver/node';

export default function describeLibraries(): void {
  defaultRepos();
}
