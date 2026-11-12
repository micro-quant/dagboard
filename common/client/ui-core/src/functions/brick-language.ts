// A brick's language: the language of the runtime it runs in, as the runtime catalogue
// lists it, such as Pyodide's Python and webR's R in the single-user app. A new brick's
// page offers each language the catalogue has, Python first, and starts the brick from that
// language's template. The editor highlights it as that language, and the syntax check runs in its
// runtime. A catalogue of one language, such as studio's, offers no choice.
import type {
  RuntimeDescriptor,
  RuntimeEnvironmentId,
} from '@microquant/api-core';

import { LINK_BRICK_TEMPLATE } from './link-brick.ts';
import { runtimeName, type BrickKind } from './utils/fn-utils.ts';

/** Each language's name, as the page and the picker say it. */
const LANGUAGE_LABELS: Record<string, string> = { python: 'Python', r: 'R' };

/** The language a brick is in, unless the catalogue says otherwise. */
export const DEFAULT_LANGUAGE = 'python';

/** A language the catalogue has, and the runtime a new brick in it runs in. */
export interface BrickLanguage {
  language: string;
  label: string;
  /** The runtime, `<org>.<bucket>/<name>`. */
  runtime: string;
}

/** A language's name, such as `R`, or the language itself for one the app doesn't name. */
export function languageLabel(language: string): string {
  return LANGUAGE_LABELS[language] ?? language;
}

/**
 * The languages the catalogue's `runtimes` have, each with its first runtime: Python first, then
 * the others in the catalogue's order. A runtime with no language is left out.
 */
export function brickLanguages(
  runtimes: readonly RuntimeDescriptor[]
): BrickLanguage[] {
  const languages = new Map<string, BrickLanguage>();
  for (const { id, language } of runtimes) {
    const runtime = runtimeName(id);
    if (!language || runtime === undefined || languages.has(language)) continue;
    languages.set(language, {
      language,
      label: languageLabel(language),
      runtime,
    });
  }
  return [...languages.values()].sort(
    (a, b) =>
      Number(b.language === DEFAULT_LANGUAGE) -
      Number(a.language === DEFAULT_LANGUAGE)
  );
}

/**
 * The runtime a new brick runs in, which it saves as its `runtime_env_id`: the first of the language
 * `picked`, or of Python until one is, or else of the first language there is.
 */
export function newBrickRuntime(
  languages: readonly BrickLanguage[],
  picked: string | undefined
): string | undefined {
  return (languages.find(({ language }) => language === picked) ?? languages[0])
    ?.runtime;
}

/** The language of `runtime`, `<org>.<bucket>/<name>`, as the catalogue's `runtimes` list it, if they do. */
export function languageOf(
  runtime: string | null | undefined,
  runtimes: readonly RuntimeDescriptor[]
): string | undefined {
  if (runtime == null) return undefined;
  return (
    runtimes.find(({ id }) => runtimeName(id) === runtime)?.language ||
    undefined
  );
}

/**
 * The language a brick's box in the graph names, such as `R`: its runtime's, where the
 * catalogue's `runtimes` have more than one language, as the single-user app's Python and R do, so
 * that a dagboard that mixes them shows which brick runs in which. None where there's one language.
 */
export function graphLanguage(
  runtime: RuntimeEnvironmentId | undefined,
  runtimes: readonly RuntimeDescriptor[]
): string | undefined {
  if (brickLanguages(runtimes).length < 2) return undefined;
  const language = languageOf(runtimeName(runtime), runtimes);
  return language === undefined ? undefined : languageLabel(language);
}

/** Monaco's language for a brick's code: R for R, and Python for any other. */
export function editorLanguage(language: string | undefined): 'python' | 'r' {
  return language === 'r' ? 'r' : 'python';
}

/**
 * A new Logic Brick's code in Python, which R's computes too: a function with a typed input and
 * output, and a docstring in the format the library's bricks use, which the app shows as the brick's
 * description.
 */
export const PYTHON_TEMPLATE = `import pandas as pd


def handle(n: int = 5) -> pd.DataFrame:
    '''Hello world

    A table of the first n numbers and their squares.

    Args:
        n: how many rows.

    Returns:
        a table with the columns number and square, one row per number.
    '''
    numbers = pd.Series(range(1, n + 1))
    return pd.DataFrame({'number': numbers, 'square': numbers ** 2})
`;

/**
 * A new Logic Brick's code in R, Python's table: a function with roxygen tags for its input and its
 * output's columns (common/workers/r), and an error that says what's wrong. Plain comments above
 * the tags say what they do, which roxygen's #' lines can't, since the app shows those as the brick's
 * description, and R's own docs don't say how a brick reads them.
 */
export const R_TEMPLATE = `# A brick is a function named handle: its arguments are its inputs, and what it returns is its
# output. The #' lines above it describe it: a title, the line the app shows, an @param for each
# input with its type, and @return with the type of each of the result's columns. An argument's
# default is its input's first value.

#' Hello world
#'
#' A table of the first n numbers and their squares.
#' @param n integer How many rows, 1 or more
#' @return data.frame(integer, numeric)
handle <- function(n = 5L) {
  # stop() ends the run with its message, which the app shows on the brick
  if (n < 1) stop("n must be 1 or more", call. = FALSE)
  x <- seq_len(n)
  data.frame(number = x, square = x^2)
}
`;

/** A new Link Brick's code in R: a client of a CSV file on the web, which \`brick_kind\` marks as a Link Brick. */
export const R_LINK_BRICK_TEMPLATE = `#' A CSV file on the web
#'
#' The rows of the CSV file at a URL: change it to yours. In the browser, the file's host must let
#' pages from other sites read it (CORS).
#' @param url character The file's URL
#' @return data.frame
handle <- function(url = "https://raw.githubusercontent.com/vincentarelbundock/Rdatasets/master/csv/datasets/mtcars.csv") {
  # A file that can't be read stops the run with what went wrong, which the app shows on the brick
  tryCatch(read.csv(url), error = function(e) {
    stop(sprintf(
      "The file couldn't be read: %s. In the browser, its host must also let other sites read it (CORS).",
      conditionMessage(e)
    ), call. = FALSE)
  })
}

brick_kind <- "link"
`;

const TEMPLATES: Record<string, Record<BrickKind, string>> = {
  python: { logic: PYTHON_TEMPLATE, link: LINK_BRICK_TEMPLATE },
  r: { logic: R_TEMPLATE, link: R_LINK_BRICK_TEMPLATE },
};

/** A new brick's code of `kind` in `language`: that language's template, or Python's for a language with none. */
export function brickTemplate(language: string, kind: BrickKind): string {
  return (TEMPLATES[language] ?? TEMPLATES[DEFAULT_LANGUAGE]!)[kind];
}

const sameCode = (a: string, b: string) =>
  a.replaceAll('\r\n', '\n') === b.replaceAll('\r\n', '\n');

/**
 * The code a new brick starts with once its language changes from `from` to `to`: the template of
 * the same kind in `to`, while `code` is still a template of `from`, and `code` as it is once the
 * user has changed it, or for a language with no template.
 */
export function codeInLanguage(code: string, from: string, to: string): string {
  const kind = (Object.keys(TEMPLATES[from] ?? {}) as BrickKind[]).find(
    (kind) => sameCode(code, TEMPLATES[from]![kind])
  );
  return kind === undefined ? code : (TEMPLATES[to]?.[kind] ?? code);
}
