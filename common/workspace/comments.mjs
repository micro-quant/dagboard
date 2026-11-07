// The comment check: the repo's comments, docs and test names describe the code, for someone who
// has never seen the issues and plans behind it. It fails on what only those explain: references to
// issues and pull requests, plan step codes, decisions dated or credited to a maintainer, and
// changes dated or tied to an event, such as a demo. comments-allow.mjs names the terms that look
// like these but belong. From the repo root, as `npm run check:oss-comments`:
//   node common/workspace/comments.mjs [path...]
// It reads the files git tracks, or, outside a git repo, every file but those in node_modules and
// hidden folders. With paths, it checks only the files under them.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ALLOWED } from './comments-allow.mjs';

/**
 * @typedef {{ file: string, line: number, kind: string, term: string, context: string }} CommentHit
 * @typedef {{ start: number, end: number }} Span
 * @typedef {{ file?: string, term: RegExp, reason: string }} Allowed
 */

// The JavaScript family, which TypeScript's parser reads
const SCRIPT = /\.(?:[cm]?[jt]sx?)$/;
// Languages whose comments start with #, to the end of the line
const HASH = /\.(?:py|pyi|r|sh|bash|toml|ya?ml|conf|ini|cfg|jq|in)$|(?:^|\/)(?:\.gitignore|\.gitattributes|\.npmignore|Dockerfile|Makefile)$/i;
// Languages with C's comments, // and /* */
const C_LIKE = /\.(?:css|scss|less|proto|go|c|h|java)$/;
// Data whose comments, and whose values of keys such as description, are prose
const JSON_FILE = /\.(?:json|jsonc|json5)$/;
// Prose from end to end
const PROSE = /\.(?:md|markdown|txt|rst|html?)$|(?:^|\/)(?:README|NOTICE|LICENSE|CHANGELOG)[^/]*$/i;

/**
 * The parts of a file that are prose for its readers: its comments, docstrings and the names of its
 * tests, or all of it for a document. Data, such as JSON, has none.
 * @param {string} path
 * @param {string} text
 * @returns {Span[]}
 */
export function proseSpans(path, text) {
  if (PROSE.test(path)) return [{ start: 0, end: text.length }];
  if (SCRIPT.test(path)) return scriptSpans(path, text);
  if (/\.py$/i.test(path)) return pythonSpans(text);
  if (HASH.test(path)) return hashSpans(text);
  if (JSON_FILE.test(path)) return jsonSpans(text);
  if (C_LIKE.test(path)) return cSpans(text, path.endsWith('.css') || path.endsWith('.scss') || path.endsWith('.less'));
  return [];
}

/** @type {typeof import('typescript') | undefined} */
let typescript;
/** TypeScript, from the workspace's node_modules, loaded on the first script. */
function ts() {
  typescript ??= createRequire(import.meta.url)('typescript');
  return /** @type {typeof import('typescript')} */ (typescript);
}

// The test runners' functions whose first argument names a test or a group of tests
const TEST_FUNCTIONS = new Set(['describe', 'it', 'test', 'bench', 'suite']);

/**
 * A script's comments, and the names of its tests: the first argument of describe, it, test and
 * their forms such as test.each(...) and test.skip.
 * @param {string} path
 * @param {string} text
 * @returns {Span[]}
 */
function scriptSpans(path, text) {
  const t = ts();
  const kind = path.endsWith('x') ? t.ScriptKind.TSX : /\.[cm]?js$/.test(path) ? t.ScriptKind.JS : t.ScriptKind.TS;
  const source = t.createSourceFile(path, text, t.ScriptTarget.Latest, true, kind);
  /** @type {Map<number, Span>} */
  const spans = new Map();
  /** @param {import('typescript').CommentRange[] | undefined} ranges */
  const add = (ranges) => {
    for (const { pos, end } of ranges ?? []) spans.set(pos, { start: pos, end });
  };
  /** The name at the root of a callee, such as test in test.each([...]). @param {import('typescript').Expression} callee */
  const root = (callee) => {
    let node = callee;
    for (;;) {
      if (t.isPropertyAccessExpression(node)) node = node.expression;
      else if (t.isCallExpression(node)) node = node.expression;
      else if (t.isTaggedTemplateExpression(node)) node = node.tag;
      else break;
    }
    return t.isIdentifier(node) ? node.text : undefined;
  };
  /** @param {import('typescript').Node} node */
  const visit = (node) => {
    add(t.getLeadingCommentRanges(text, node.pos));
    add(t.getTrailingCommentRanges(text, node.end));
    if (t.isCallExpression(node) && TEST_FUNCTIONS.has(root(node.expression) ?? '')) {
      // A string, a template or strings joined with +
      const [name] = node.arguments;
      /** @param {import('typescript').Node} part @returns {boolean} */
      const isName = (part) =>
        t.isStringLiteral(part) ||
        t.isNoSubstitutionTemplateLiteral(part) ||
        t.isTemplateExpression(part) ||
        (t.isBinaryExpression(part) && part.operatorToken.kind === t.SyntaxKind.PlusToken && isName(part.left) && isName(part.right));
      if (name !== undefined && isName(name)) {
        spans.set(name.getStart(source), { start: name.getStart(source), end: name.end });
      }
    }
    // Every child, tokens too, so that a comment before a closing brace counts
    for (const child of node.getChildren(source)) visit(child);
  };
  visit(source);
  return [...spans.values()].sort((a, b) => a.start - b.start);
}

/**
 * The comments of a language whose comments start with #, outside its strings.
 * @param {string} text
 * @returns {Span[]}
 */
function hashSpans(text) {
  /** @type {Span[]} */
  const spans = [];
  /** @type {string | undefined} */
  let quote;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote !== undefined) {
      if (char === '\\') i++;
      else if (char === quote || char === '\n') quote = undefined;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '#') {
      const end = text.indexOf('\n', i);
      spans.push({ start: i, end: end === -1 ? text.length : end });
      i = end === -1 ? text.length : end;
    }
  }
  return spans;
}

/**
 * Python's comments, and its triple-quoted strings, which hold its docstrings.
 * @param {string} text
 * @returns {Span[]}
 */
function pythonSpans(text) {
  /** @type {Span[]} */
  const spans = [];
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '#') {
      const end = text.indexOf('\n', i);
      spans.push({ start: i, end: end === -1 ? text.length : end });
      i = end === -1 ? text.length : end;
    } else if (char === '"' || char === "'") {
      const triple = text.startsWith(char.repeat(3), i);
      const close = triple ? char.repeat(3) : char;
      let j = i + close.length;
      while (j < text.length && !text.startsWith(close, j) && (triple || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1;
      const end = Math.min(text.length, j + close.length);
      if (triple) spans.push({ start: i, end });
      i = end - 1;
    }
  }
  return spans;
}

/**
 * The comments of a language with C's comments, outside its strings: /* *\/ always, and // unless
 * `blockOnly`, as in CSS, where // isn't a comment.
 * @param {string} text
 * @param {boolean} blockOnly
 * @returns {Span[]}
 */
function cSpans(text, blockOnly) {
  /** @type {Span[]} */
  const spans = [];
  /** @type {string | undefined} */
  let quote;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote !== undefined) {
      if (char === '\\') i++;
      else if (char === quote || char === '\n') quote = undefined;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      spans.push({ start: i, end: end === -1 ? text.length : end + 2 });
      i = end === -1 ? text.length : end + 1;
    } else if (!blockOnly && text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      spans.push({ start: i, end: end === -1 ? text.length : end });
      i = end === -1 ? text.length : end;
    }
  }
  return spans;
}

// The keys whose values are prose in a JSON file, such as a package's description
const PROSE_KEY = /"(?:description|\$comment|comment|summary|note|why|reason)"\s*:\s*"(?:[^"\\]|\\.)*"/g;

/**
 * A JSON file's comments, as tsconfig.json has, and its prose keys' values.
 * @param {string} text
 * @returns {Span[]}
 */
function jsonSpans(text) {
  const spans = cSpans(text, false);
  for (const match of text.matchAll(PROSE_KEY)) spans.push({ start: match.index, end: match.index + match[0].length });
  return spans.sort((a, b) => a.start - b.start);
}

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?';
const DATE = new RegExp(`\\b(?:${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}(?!\\w)|20\\d\\d-\\d\\d-\\d\\d\\b)`);
// A date in digits, with slashes or dots, in either order of day and month: 7/7/2026, 31.12.24
const NUMERIC_DATE = '\\b\\d{1,2}[/.]\\d{1,2}[/.](?:\\d{4}|\\d{2})(?![\\d/.])';
// A date that something was done on or waits for: on 7/7/2026, from Oct 23, until 2026-10-24.
// A date on its own, such as a format's example, 28/10/2026, isn't one
const ON_DATE = new RegExp(`\\b(?:[Oo]n|[Ff]rom|[Ss]ince|[Aa]s of|[Aa]fter|[Bb]efore|[Uu]ntil)\\s+(?:the\\s+)?(?:${DATE.source}|${NUMERIC_DATE})`);

/**
 * @typedef {object} CommentRule
 * @property {string} kind what a hit is, as the check reports it
 * @property {RegExp} pattern global
 * @property {'all' | 'prose'} where the whole file's text, or only its prose
 * @property {(text: string, index: number, term: string) => boolean} [skip]
 * @property {(term: string) => string} [show] the part of a match that the check reports, all of it by default
 */

/** @type {CommentRule[]} */
export const RULES = [
  {
    kind: 'a reference to an issue or a pull request',
    where: 'all',
    pattern: /(?<![\w&/'"`#=-])#\d{1,5}(?![\w-])/g,
    // A colour, by what comes before or after it, as CSS writes one
    skip: (text, index, term) => {
      const line = text.slice(text.lastIndexOf('\n', index - 1) + 1, index);
      return (
        /(?::|\b(?:solid|dashed|dotted|double|inset|color|background|fill|stroke)|\b(?:var|rgba?|hsla?|color-mix|[a-z-]*gradient|drop-shadow)\([^)]*)\s*$/i.test(line) ||
        /^\s*[;!}]/.test(text.slice(index + term.length, index + term.length + 3))
      );
    },
  },
  {
    kind: 'a reference to an issue or a pull request',
    where: 'prose',
    pattern: /\b(?:[Ii]ssues?|[Pp]ull requests?|PRs?)\s+\d{2,5}\b/g,
  },
  {
    kind: 'a plan step code',
    where: 'prose',
    // One or two capitals and a number, with a letter after it for a part of a step, as a plan names
    // its steps. Not a link's line anchor, after a #, or a spreadsheet's cell after its sheet's name
    // and a !
    pattern: /(?<![\w$.\-/#!])[A-Z]{1,2}\d{1,2}[a-z]?(?![\w$-])/g,
    // A spreadsheet's range, such as A1:B2, a version, such as V5.2, or a term in quotes, as an
    // example of a value: "Q1"
    skip: (text, index, term) => {
      const before = text[index - 1] ?? '';
      const after = text[index + term.length] ?? '';
      return /^[:.]\w/.test(text.slice(index + term.length, index + term.length + 2)) || before === ':' || (/["'`‘“]/.test(before) && /["'`’”]/.test(after));
    },
  },
  {
    kind: "a decision, with its date or a maintainer's name",
    where: 'prose',
    // On one line, a decision or a maintainer, and a date
    pattern: /^.*\b(?:[Mm]aintainers?|[Dd]ecided|[Dd]ecisions?|[Aa]greed)\b.*$/gm,
    skip: (text, index, term) => !DATE.test(term),
    show: (term) => term.match(DATE)?.[0] ?? term,
  },
  {
    kind: 'a change dated or tied to an event',
    where: 'prose',
    // A change to the code and, at most two words on, the date it was made on or waits for, such as
    // a fix done on a given day, or a workaround until one. Not a change the code handles, such as a
    // clock's, or a date further on in the sentence, such as the day data was retrieved on
    pattern: new RegExp(
      `\\b(?:[Dd]one|[Ff]ix(?:es|ed)?|[Aa]dded|[Cc]hanged|[Rr]emoved|[Ii]ntroduced|[Ii]mplemented|[Uu]pdated|[Pp]atched|[Rr]everted|[Ww]orkaround|[Tt]emporary|[Hh]ack)(?:\\s+[\\w'-]+){0,2}?\\s+${ON_DATE.source}`,
      'g',
    ),
    show: (term) => term.match(ON_DATE)?.[0] ?? term,
  },
  {
    kind: 'a change dated or tied to an event',
    where: 'prose',
    // A demo that the code waits for, by the word before it, such as after or until, or the day
    // after it, such as tomorrow. Data or a sample meant for demos is what it's for, not an event
    pattern: /\b(?:(?:after|before|until|since)\s+(?:(?:the|a|an|our|this|next)\s+)?demo|demo\s+(?:on|tomorrow|today|tonight|next\s+week))\b/gi,
  },
];

/**
 * Whether the allow-list names a hit.
 * @param {string} file
 * @param {string} term
 * @param {readonly Allowed[]} allowed
 */
function isAllowed(file, term, allowed) {
  return allowed.some((entry) => (entry.file === undefined || file === entry.file || file.startsWith(`${entry.file}/`)) && entry.term.test(term));
}

const AROUND = 40;

/**
 * The comment rules' hits in one file's text, less those the allow-list names.
 * @param {string} file the path from the repo root
 * @param {string} text
 * @param {readonly Allowed[]} [allowed]
 * @returns {CommentHit[]}
 */
export function checkText(file, text, allowed = ALLOWED) {
  /** @type {CommentHit[]} */
  const hits = [];
  /** @type {Span[] | undefined} */
  let spans;
  for (const { kind, pattern, where, skip, show } of RULES) {
    /** @type {Array<[number, string]>} */
    const parts = [];
    if (where === 'all') {
      parts.push([0, text]);
    } else {
      spans ??= proseSpans(file, text);
      for (const { start, end } of spans) parts.push([start, text.slice(start, end)]);
    }
    for (const [offset, part] of parts) {
      for (const match of part.matchAll(pattern)) {
        const [term] = match;
        if (skip?.(part, match.index, term)) continue;
        // A rule whose match is its line reports the part of it that matters, such as its date
        const shown = show?.(term) ?? term;
        if (isAllowed(file, shown, allowed)) continue;
        const index = offset + match.index + (term.indexOf(shown) > 0 ? term.indexOf(shown) : 0);
        const line = text.slice(0, index).split('\n').length;
        const before = text.slice(Math.max(0, index - AROUND), index);
        const after = text.slice(index + shown.length, index + shown.length + AROUND);
        hits.push({ file, line, kind, term: shown, context: `${before}${shown}${after}`.replace(/\s+/g, ' ').trim() });
      }
    }
  }
  return hits.sort((a, b) => a.line - b.line);
}

/** Whether a file's contents are text: no NUL in its first 8 KiB. @param {Buffer} contents */
const isText = (contents) => !contents.subarray(0, 8192).includes(0);

/**
 * The repo's files, by their paths from its root: those git tracks, or, outside a git repo, every
 * file but those in node_modules and hidden folders.
 * @param {string} root
 * @returns {string[]}
 */
export function repoFiles(root) {
  const listed = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (listed.status === 0) return listed.stdout.split('\0').filter(Boolean);
  /** @param {string} folder @returns {string[]} */
  const walk = (folder) =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : walk(path);
      return entry.isFile() ? [relative(root, path).split('\\').join('/')] : [];
    });
  return walk(root).sort();
}

/**
 * Checks files of a repo, by their paths from its root, as they are in its working tree.
 * @param {{ root: string, files: string[], paths?: string[], allowed?: readonly Allowed[] }} options
 *   paths: only the files under these, from the root
 * @returns {CommentHit[]}
 */
export function checkFiles({ root, files, paths = [], allowed = ALLOWED }) {
  const wanted = paths.map((path) => posix.normalize(path).replace(/\/$/, ''));
  /** @type {CommentHit[]} */
  const hits = [];
  for (const file of files) {
    if (wanted.length > 0 && !wanted.some((path) => path === '.' || file === path || file.startsWith(`${path}/`))) continue;
    let contents;
    try {
      contents = readFileSync(resolve(root, file));
    } catch {
      continue; // deleted in the working tree
    }
    if (isText(contents)) hits.push(...checkText(file, contents.toString('utf8'), allowed));
  }
  return hits;
}

/**
 * The hits as the check prints them, one per line, by file and line.
 * @param {CommentHit[]} hits
 */
export function report(hits) {
  return hits.map(({ file, line, kind, term, context }) => `${file}:${line}: ${kind}, ${term}: ${context}`).join('\n');
}

/** What the check prints after its hits. */
export const ADVICE =
  "The comments, docs and test names say what the code does and why, with no issue numbers, plan step codes, dated decisions or changes tied to a date or a demo: the reason goes in the comment itself. A term that belongs, such as a spreadsheet's cell, goes in common/workspace/comments-allow.mjs, with its reason.";

/** The root of the git repo that the command runs in, or the folder it runs in outside one. */
export function commandRoot() {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  return top.status === 0 ? top.stdout.trim() : process.cwd();
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positionals } = parseArgs({ allowPositionals: true });
  const root = commandRoot();
  const hits = checkFiles({ root, files: repoFiles(root), paths: positionals });
  if (hits.length > 0) {
    console.error(report(hits));
    console.error(`\n${hits.length} found. ${ADVICE}`);
    process.exit(1);
  }
  console.log("The repo's comments are clean.");
}
