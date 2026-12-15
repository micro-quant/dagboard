// The analysis in brief that start_import gives: for every kind of file, at most MAX_ANALYSIS_CHARS,
// with what a build starts from, and a last line that says what it left out and names the tools that
// give the rest. bridge-core's expected analyses of its samples stand for real ones, and analyses
// longer than any sample's for a large workbook, notebook or project.

import { readdirSync, readFileSync } from 'node:fs';
import { MAX_ANALYSIS_CHARS } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { analysisBrief, projectKinds, type AnalysisKind } from '../../src/code-import/analysis-brief.ts';
import { SAMPLES } from './fake-analyser.ts';

// Each sample's expected analysis, by the kind of brief it makes
const samples: [string, AnalysisKind, string][] = [
  ...(['notebooks', 'modules'] as const).flatMap((folder) => analyses(folder).map(([name, text]) => [name, 'code', text] as [string, AnalysisKind, string])),
  ...analyses('workbooks').map(([name, text]) => [name, 'sheet', text] as [string, AnalysisKind, string]),
  ...analyses('projects').map(([name, text]) => [name, 'project', text] as [string, AnalysisKind, string]),
];

function analyses(folder: string): [string, string][] {
  const url = new URL(`${folder}/`, SAMPLES);
  return readdirSync(url).filter((name) => name.endsWith('.analysis.json')).map((name) => [`${folder}/${name}`, readFileSync(new URL(name, url), 'utf8')]);
}

// The tools that the last line of each kind's brief names for the rest
const REST: Record<AnalysisKind, RegExp> = {
  code: /analyze_code gives the whole analysis, and read_code the source of the steps you name\.$/,
  sheet: /analyze_sheet gives the whole analysis, .*and read_sheet the cells of the ranges you name\.$/,
  project: /analyze_project gives the whole overview\. analyze_code and read_code read a file of the project .*, and analyze_sheet and read_sheet a workbook of it\.$/,
};

const lastLine = (brief: string) => brief.slice(brief.lastIndexOf('\n') + 1);

describe("an analysis in brief, as start_import gives it", () => {
  it("reads bridge-core's samples of every kind", () => {
    expect(new Set(samples.map(([, kind]) => kind))).toEqual(new Set(['code', 'sheet', 'project']));
    expect(samples.length).toBeGreaterThanOrEqual(10);
  });

  it.each(samples)('of %s is whole, under the cap, and names the tools that give the rest', (_, kind, text) => {
    const brief = analysisBrief(kind, text);
    expect(brief.length).toBeLessThanOrEqual(MAX_ANALYSIS_CHARS);
    const { source } = JSON.parse(text) as { source: { name: string } };
    expect(brief.startsWith(`${source.name}: `)).toBe(true);
    expect(lastLine(brief)).toMatch(/^Nothing is left out\. /);
    expect(lastLine(brief)).toMatch(REST[kind]);
  });

  it("gives a notebook's inputs, outputs, steps and saved outputs, which a build and its checks start from", () => {
    const brief = analysisBrief('code', samples.find(([name]) => name === 'notebooks/sales_report.analysis.json')![2]);
    expect(brief).toContain('- WINDOW = 3 (int, input integer) at parameters line 4');
    expect(brief).toContain('- chart line 2: chart (line) of daily (by ax.plot)');
    expect(brief).toContain('- rolling "Rolling mean": defines daily, rolling; uses sales, WINDOW');
    expect(brief).toContain('- rolling: stream stdout "24 days, 545 units in total"');
    expect(brief).toContain('- imports pandas, matplotlib');
  });

  it("gives a workbook's tables with their columns and types, its inputs, and its formulas with the values Excel saved", () => {
    const brief = analysisBrief('sheet', samples.find(([name]) => name === 'workbooks/sales.analysis.json')![2]);
    expect(brief).toContain('- Orders!A1:F21: 20 rows in data/sales/Orders.csv; Date (date), Region (text), Units (integer), Price (number); first row ["2024-01-03","South",2,2.5]');
    expect(brief).toContain('- Inputs!B3 "Tax rate" = 0.25 (number, percent)');
    expect(brief).toContain('- Orders!E2:E21 "Revenue": =C2*D2 (down, 20 cells, in Orders!A1:F21, output) saved count 20, sum 575, min 5, max 52.5');
    expect(brief).toContain('- Summary!B1 "Total revenue": =SUM(Orders!E2:E21) (single, 1 cell, output) saved 575');
    expect(brief).toContain('- Orders/chart1: line "Revenue"; Revenue Orders!$E$2:$E$21 by Orders!$A$2:$A$21');
  });

  it("gives a project's entry points first, with what each imports and reads, then its other files", () => {
    const brief = analysisBrief('project', samples.find(([name]) => name === 'projects/sales_project.analysis.json')![2]);
    expect(brief).toMatch(/^sales_project\.zip: a project of 9 files in sales_project\/\. Read a file of it as `sales_project\.zip\/<path>`\./);
    expect(brief.indexOf('Entry points:')).toBeLessThan(brief.indexOf('Other files:'));
    expect(brief).toContain('- sales_project/report.ipynb (notebook): "Weekly sales report"; imports sales_project/sales/metrics.py; packages matplotlib, pandas; reads sales_project/data/orders.csv');
    expect(brief).toContain('- sales_project/data/orders.csv (data): in data/sales_project/data/orders.csv');
    expect(projectKinds(samples.find(([name]) => name === 'projects/sales_project.analysis.json')![2]).sort()).toEqual(['data', 'module', 'notebook', 'text']);
  });

  it.each([
    ['a workbook of 400 formula groups', 'sheet', bigWorkbook(400), 'formula groups', 400],
    ['a notebook of 300 code steps', 'code', bigNotebook(300), 'code steps', 300],
    ['a project of 500 files', 'project', bigProject(500), 'other files', 499],
  ] as const)('of %s keeps the first of each part that fit, and says how many it left out', (_, kind, text, what, all) => {
    const brief = analysisBrief(kind, text);
    expect(brief.length).toBeLessThanOrEqual(MAX_ANALYSIS_CHARS);
    expect(brief.length).toBeGreaterThan(MAX_ANALYSIS_CHARS - 400);
    const last = lastLine(brief);
    expect(last).toMatch(REST[kind]);
    const left = new RegExp(`(\\d+) of ${all} ${what}`).exec(last);
    expect(left, last).not.toBeNull();
    // Those it gives, from the first, and those it left out, make up the part
    const items = brief.split('\n').filter((line) => line.startsWith('- '));
    expect(Number(left![1])).toBeGreaterThan(0);
    expect(items.length + Number(left![1])).toBeGreaterThanOrEqual(all);
    expect(analysisBrief(kind, text, 1500).length).toBeLessThanOrEqual(1500);
  });
});

function bigWorkbook(groups: number): string {
  return JSON.stringify({
    source: { kind: 'workbook', name: 'big.xlsx', format: 'xlsx' },
    sheets: [{ name: 'Model', kind: 'worksheet', visible: true, dimension: `A1:Z${groups}`, cells: groups * 26, formulas: groups }],
    tables: [], inputs: [], names: [], charts: [], issues: [],
    groups: Array.from({ length: groups }, (_, i) => ({
      id: `Model!B${i + 1}`, direction: 'single', cells: 1, formula: `=SUMIF(Data!A:A,"x${i}",Data!B:B)*Rate`, label: `Line ${i + 1}`, table: null, output: i % 2 === 0, value: i, values: null,
    })),
  });
}

function bigNotebook(steps: number): string {
  return JSON.stringify({
    source: { kind: 'notebook', name: 'big.ipynb', kernel: { name: 'python3' } },
    steps: Array.from({ length: steps }, (_, i) => ({ id: `cell-${i + 1}`, kind: 'code', heading: 'Model', defines: [`x${i}`], uses: i === 0 ? [] : [`x${i - 1}`], mutates: [], parsed: true })),
    parameters: [], outputs: [], issues: [], savedOutputs: [], imports: { modules: [], packages: [] },
  });
}

function bigProject(files: number): string {
  return JSON.stringify({
    source: { name: 'big.zip', files }, root: 'big/',
    files: Array.from({ length: files }, (_, i) => ({
      path: `big/pkg/module_${i}.py`, kind: 'module', entry: i === 0, test: false, title: `Module ${i}`, imports: [], importedBy: [], packages: ['pandas'], reads: [], dataFile: null, issue: null,
    })),
    requirements: [], skipped: [],
  });
}
