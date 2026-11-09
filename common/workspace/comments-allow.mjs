// The comment check's exceptions (comments.mjs): terms that look like what it fails on, but belong in
// the repo. Each names its term, as a RegExp that matches all of it, the file or folder it's allowed
// in, or none for everywhere, and why it belongs.

// The examples library's Python folder
const EXAMPLES = 'userlibs/examples/py';

/**
 * A term allowed in a file or folder of the examples library.
 * @param {RegExp} term
 * @param {string} file the path in the library's folder
 * @param {string} reason
 * @returns {import('./comments.mjs').Allowed[]}
 */
function inExamples(term, file, reason) {
  return [{ term, file: `${EXAMPLES}/${file}`, reason }];
}

/** @type {readonly import('./comments.mjs').Allowed[]} */
export const ALLOWED = [
  { term: /^CO2$/, reason: 'carbon dioxide, as in the CO2 at Mauna Loa sample' },
  { term: /^RE2$/, reason: 'the regex engine that Firebase Hosting rules use' },
  { term: /^CC0$/, reason: "Creative Commons' public domain dedication, a licence" },
  { term: /^TC39$/, reason: "ECMAScript's standards committee" },
  { term: /^HC3$/, reason: 'a kind of robust standard errors in a regression' },
  { term: /^R0$/, reason: 'the basic reproduction number of an epidemic' },
  { term: /^A4$/, reason: 'the paper size' },
  ...inExamples(/^(?:M1[0-3]|[MQSA]0\d)$/, 'examples/feeds/bls', "the US Bureau of Labor Statistics' period codes, such as M13 and Q05"),
  ...inExamples(/^(?:M1[0-3]|[MQSA]0\d)$/, 'examples/tests/test_feeds.py', "the US Bureau of Labor Statistics' period codes, such as M13 and Q05"),
  ...inExamples(/^SP00$/, 'examples/apis/ecb', "the ECB's code for the spot rate"),
  ...inExamples(/^S\d\d$/, 'examples/routing', "the routing sample's stops, S01 to S40"),
  { term: /^S3$/, reason: "Amazon's object storage" },
  { term: /^F1$/, file: 'common/client/ui-core/src/dashboards/dashboards-page/components/data-list-processing/hooks/useDashboardsPageKeybindings.ts', reason: 'a function key' },
  { term: /^F[18]$/, file: 'common/client/ui-core/src/functions/components/editor', reason: "a function key: Alt + F1 lists a code editor's keys, and F8 goes to the next problem in its code" },
  { term: /^F1$/, file: 'common/client/ui-core/src/dashboards/edit-mode/node/CssEditor.tsx', reason: "a function key: Alt + F1 lists a code editor's keys" },
  // Spreadsheets' cells, in the code that reads and describes workbooks
  { term: /^[A-Z]{1,2}\d{1,2}$/, file: 'common/contracts/ai/sheet-analysis.json', reason: "a spreadsheet's cell, such as A1" },
  { term: /^[A-Z]{1,2}\d{1,2}$/, file: 'common/workers/py/bridge_core/analysis/formula.py', reason: "a spreadsheet's cell, such as A1" },
  { term: /^[A-Z]{1,2}\d{1,2}$/, file: 'common/workers/py/tests/test_sheet.py', reason: "a spreadsheet's cell, such as A1" },
  { term: /^[A-Z]{1,2}\d{1,2}$/, file: 'common/workers/py/tests/workbooks.py', reason: "a spreadsheet's cell, such as A1" },
  ...inExamples(/^A1$/, 'examples/files/excel_file.py', "a spreadsheet's first cell"),
  { term: /^A\d$/, file: 'common/contracts/shared/ts/dagboard_pb.ts', reason: "the paper sizes' enum values, A0 to A7, as protoc-gen-es writes them" },
  // The sample data's own names
  { term: /^D\d$/, file: 'singleuser/monoserver/test', reason: "the tests' dagboards, named D1 to D3" },
  ...inExamples(/^W\d$/, 'examples/sites', "the site sample's warehouses, W1 and on"),
  { term: /^W\d$/, file: 'singleuser/client/app/e2e/samples.e2e.ts', reason: "the site sample's warehouses, W1 and on" },
  ...inExamples(/^Q[13]$/, 'examples/performance/distribution.py', 'the first and third quartiles'),
  ...inExamples(/^M\d$/, 'examples/quakes', 'the magnitude bands, such as M5 to 5.9'),
  ...inExamples(/^CP00$/, 'examples/apis/eurostat', "Eurostat's COICOP code for all items"),
];
