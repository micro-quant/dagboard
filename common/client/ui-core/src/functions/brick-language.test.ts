// A brick's language: the languages the catalogue has, Python first, the runtime a new brick
// saves for the one picked, and the templates a new brick moves between as its language changes.
import type { RuntimeDescriptor } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import {
  brickLanguages,
  codeInLanguage,
  editorLanguage,
  graphLanguage,
  languageOf,
  newBrickRuntime,
  PYTHON_TEMPLATE,
  R_LINK_BRICK_TEMPLATE,
  R_TEMPLATE,
} from './brick-language.ts';
import { LINK_BRICK_TEMPLATE } from './link-brick.ts';

const runtime = (name: string, language?: string): RuntimeDescriptor => ({
  id: { org: 'acme', bucket: 'lib', name },
  ...(language !== undefined && { language }),
});
// The single-user app's catalogue, with R listed first to show Python still comes first
const RUNTIMES = [runtime('r', 'r'), runtime('pyodide', 'python'), runtime('other-python', 'python'), runtime('bare')];

describe("the catalogue's languages", () => {
  it('are one per language, with its first runtime, Python first', () => {
    expect(brickLanguages(RUNTIMES)).toEqual([
      { language: 'python', label: 'Python', runtime: 'acme.lib/pyodide' },
      { language: 'r', label: 'R', runtime: 'acme.lib/r' },
    ]);
    expect(brickLanguages([runtime('pyodide', 'python')])).toHaveLength(1);
  });

  it("name a runtime's language, and Monaco's for it", () => {
    expect(languageOf('acme.lib/r', RUNTIMES)).toBe('r');
    expect(languageOf('acme.lib/bare', RUNTIMES)).toBeUndefined();
    expect(languageOf(null, RUNTIMES)).toBeUndefined();
    expect(editorLanguage('r')).toBe('r');
    expect(editorLanguage('python')).toBe('python');
    expect(editorLanguage(undefined)).toBe('python');
  });
});

describe("a brick's language in the graph", () => {
  const id = (name: string) => ({ org: 'acme', bucket: 'lib', name });

  it("is its runtime's, named, where the catalogue has more than one language", () => {
    expect(graphLanguage(id('r'), RUNTIMES)).toBe('R');
    expect(graphLanguage(id('other-python'), RUNTIMES)).toBe('Python');
    expect(graphLanguage(id('bare'), RUNTIMES)).toBeUndefined();
    expect(graphLanguage(undefined, RUNTIMES)).toBeUndefined();
  });

  it('is none where the catalogue has one language, as studio has', () => {
    expect(graphLanguage(id('pyodide'), [runtime('pyodide', 'python'), runtime('bare')])).toBeUndefined();
  });
});

describe("a new brick's runtime, which it saves as its runtime_env_id", () => {
  const languages = brickLanguages(RUNTIMES);

  it("is Python's until another language is picked, and R's once R is", () => {
    expect(newBrickRuntime(languages, undefined)).toBe('acme.lib/pyodide');
    expect(newBrickRuntime(languages, 'r')).toBe('acme.lib/r');
    expect(newBrickRuntime(languages, 'python')).toBe('acme.lib/pyodide');
    expect(newBrickRuntime(languages, 'julia')).toBe('acme.lib/pyodide');
    expect(newBrickRuntime([], 'r')).toBeUndefined();
  });
});

describe("a new brick's template", () => {
  it("in R has roxygen tags for an input and its output's columns, says what they do, stops with a message, and returns a data.frame", () => {
    expect(R_TEMPLATE).toMatch(/^#' @param n integer /m);
    expect(R_TEMPLATE).toMatch(/^#' @return data\.frame\(integer, numeric\)$/m);
    expect(R_TEMPLATE).toMatch(/^handle <- function\(n = 5L\) \{$/m);
    expect(R_TEMPLATE).toContain('data.frame(');
    // What the tags do, in plain comments a blank line above them, which the brick's description leaves out
    expect(R_TEMPLATE).toMatch(/^# A brick is a function named handle/);
    expect(R_TEMPLATE).toMatch(/^# .*\n\n#' Hello world$/m);
    // An error the app shows as it's written
    expect(R_TEMPLATE).toMatch(/stop\("n must be 1 or more", call\. = FALSE\)/);
    expect(R_LINK_BRICK_TEMPLATE).toMatch(/^brick_kind <- "link"$/m);
    expect(R_LINK_BRICK_TEMPLATE).toContain('tryCatch(read.csv(url), error = function(e) {');
    expect(R_LINK_BRICK_TEMPLATE).toContain('(CORS)');
  });

  it('in Python is its twin: a typed input and output, and a docstring with its Args and Returns', () => {
    expect(PYTHON_TEMPLATE).toMatch(/^def handle\(n: int = 5\) -> pd\.DataFrame:$/m);
    expect(PYTHON_TEMPLATE).toMatch(/^ {4}'''Hello world$/m);
    expect(PYTHON_TEMPLATE).toMatch(/^ {4}Args:\n {8}n: /m);
    expect(PYTHON_TEMPLATE).toMatch(/^ {4}Returns:\n {8}/m);
    // pandas is the only import, which the base environment has
    expect(PYTHON_TEMPLATE.match(/^(import|from) .*$/gm)).toEqual(['import pandas as pd']);
  });

  it("follows the language while it's still a template, of the same kind", () => {
    expect(codeInLanguage(PYTHON_TEMPLATE, 'python', 'r')).toBe(R_TEMPLATE);
    expect(codeInLanguage(R_TEMPLATE, 'r', 'python')).toBe(PYTHON_TEMPLATE);
    // As an editor that saves \r\n gives it back
    expect(codeInLanguage(PYTHON_TEMPLATE.replaceAll('\n', '\r\n'), 'python', 'r')).toBe(R_TEMPLATE);
    expect(codeInLanguage(LINK_BRICK_TEMPLATE, 'python', 'r')).toBe(R_LINK_BRICK_TEMPLATE);
    expect(codeInLanguage(R_LINK_BRICK_TEMPLATE, 'r', 'python')).toBe(LINK_BRICK_TEMPLATE);
  });

  it('stays as the user changed it, or for a language with no template', () => {
    const mine = 'def handle(x: int) -> int:\n    return x';
    expect(codeInLanguage(mine, 'python', 'r')).toBe(mine);
    expect(codeInLanguage(PYTHON_TEMPLATE, 'python', 'julia')).toBe(PYTHON_TEMPLATE);
    expect(codeInLanguage(PYTHON_TEMPLATE, 'julia', 'r')).toBe(PYTHON_TEMPLATE);
  });
});
