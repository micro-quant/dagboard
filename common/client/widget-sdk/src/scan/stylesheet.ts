// A widget's stylesheet, whose @import and url() reach other hosts

import type { ScanFinding } from '@microquant/contracts/code-review';

import { type Found, REFUSED, finding, hostOf, quoted } from './findings.ts';

export function scanStylesheet(code: string): Found {
  // Comments as spaces, so the matches keep their places
  const css = code.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, (comment) => comment.replace(/[^\n]/g, ' '));
  const findings: ScanFinding[] = [];
  const literals: string[] = [];
  const at = (index: number) => {
    const before = css.slice(0, index).split('\n');
    return { line: before.length, column: before.at(-1)!.length + 1 };
  };
  const imports: [number, number][] = [];
  for (const match of css.matchAll(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]*)\1/gi)) {
    const url = match[2]!;
    imports.push([match.index, match.index + match[0].length]);
    literals.push(url);
    const host = hostOf(url, true);
    const { line, column } = at(match.index);
    findings.push(finding('network', '@import', line, column, `Imports ${host === undefined ? `the stylesheet ${quoted(url)}` : `a stylesheet from ${host}`} with @import: ${REFUSED}`, host === undefined ? [] : [host]));
  }
  for (const match of css.matchAll(/url\(\s*(["']?)([\s\S]*?)\1\s*\)/gi)) {
    const url = match[2]!.trim();
    if (imports.some(([start, end]) => match.index >= start && match.index < end) || /^(?:data|blob):/i.test(url)) {
      continue;
    }
    literals.push(url);
    const host = hostOf(url, true);
    const { line, column } = at(match.index);
    findings.push(finding('network', 'url()', line, column, `Loads ${host === undefined ? quoted(url) : `a file from ${host}`} with url(): ${REFUSED}`, host === undefined ? [] : [host]));
  }
  return { findings, literals };
}
