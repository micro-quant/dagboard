// The hygiene scan of a public repo's files: links to its owner's private repos, references to
// issues and pull requests, and fragments of ones taken out, the hosts of private services, Stripe's
// IDs, paths into the closed-source code, addresses at microQuant's domains, and the whole words
// in ARTIFACT_SCAN_TERMS, which only CI knows: the names a list in the repo would publish, such as
// internal hosts and project IDs. hygiene-allow.mjs names the matches that belong. From the repo
// root, as `npm run check:hygiene`:
//   node common/workspace/hygiene.mjs --repo <owner/name>
// --repo is the repo the files are published in, whose links are fine. It reads the files git
// tracks, or, outside a git repo, every file but those in node_modules and hidden folders, and
// fails when it finds something. Secrets are gitleaks' job, with gitleaks.toml.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { commandRoot, repoFiles } from './comments.mjs';
import { ALLOWED } from './hygiene-allow.mjs';

/**
 * @typedef {{ file: string, kind: string, term: string, context: string }} Hit
 * @typedef {{ kind: string, pattern: RegExp, id?: RuleId, hidden?: string[], skip?: (text: string, index: number, term: string) => boolean, allowed?: readonly Allowed[] }} Rule
 * @typedef {'private-path' | 'internal-host' | 'internal-email' | 'gcp-project'} RuleId the rules
 *   that an allow-list can make exceptions to: this module's private-path and internal-email, and
 *   internal-host and gcp-project, for the rules that a caller adds of its own
 * @typedef {{ rule: RuleId, term: RegExp, file?: string, reason: string }} Allowed a match that belongs
 *   in the repo: its rule, the term as a RegExp that matches all of it, the file or folder it's allowed
 *   in, or none for everywhere, and why it belongs
 */

/** The variable that holds the terms the repo can't list, as the app's artifact scan reads it (singleuser/client/app/vite/artifact-scan.ts). */
export const TERMS_VARIABLE = 'ARTIFACT_SCAN_TERMS';

const escape = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** The terms in ARTIFACT_SCAN_TERMS' value: whole words, one per line or comma-separated. */
export function variableTerms(value = '') {
  return value
    .split(/[\n,]/)
    .map((term) => term.trim())
    .filter(Boolean);
}

/**
 * microQuant's repos, besides the repo's own, that are public, so a link to one belongs anywhere:
 * the standard bricks and the samples, which the app reads as its default sources, since their
 * bricks run in the user's browser anyway. Every other repo of the owner is private.
 */
export const PUBLIC_REPOS = ['micro-quant/brickutils', 'micro-quant/samples'];

/**
 * Whether an allow-list entry names a match.
 * @param {string} file
 * @param {string} term
 * @param {readonly Allowed[]} allowed
 */
function isAllowed(file, term, allowed) {
  return allowed.some((entry) => (entry.file === undefined || file === entry.file || file.startsWith(`${entry.file}/`)) && entry.term.test(term));
}

/**
 * What the hygiene scan looks for.
 * @param {string} publicRepo the repo the files are published in, whose links are fine
 * @param {string | undefined} variable ARTIFACT_SCAN_TERMS' value
 * @param {readonly Allowed[]} allowed the matches that belong in the repo
 * @param {Rule[]} [more] rules of the caller's own, which go before the terms' rule and take the
 *   allow-list's entries for their ids too
 * @returns {Rule[]}
 */
export function hygieneRules(publicRepo, variable = process.env[TERMS_VARIABLE], allowed = ALLOWED, more = []) {
  const [owner = ''] = publicRepo.split('/');
  // The repo's own and the owner's other public ones, by name
  const names = [publicRepo, ...PUBLIC_REPOS]
    .map((repo) => repo.split('/'))
    .filter(([repoOwner, name]) => repoOwner?.toLowerCase() === owner.toLowerCase() && name)
    .map(([, name]) => escape(name ?? ''));
  /** @type {Rule[]} */
  const rules = [
    {
      kind: "a link to one of microQuant's private repos",
      pattern: new RegExp(`github\\.com/${escape(owner)}/(?!(?:${names.join('|')})(?![\\w.-]))[\\w.-]+`, 'gi'),
    },
    {
      kind: "a reference to the monorepo's issues that the rewrites left",
      pattern: /(?<![\w&/'"`#=-])#\d{1,5}(?![\w-])/g,
      // A colour, by what comes before or after it
      skip: (text, index, term) => {
        const line = text.slice(text.lastIndexOf('\n', index - 1) + 1, index);
        return (
          /(?::|\b(?:solid|dashed|dotted|double|inset|color|background|fill|stroke)|\b(?:var|rgba?|hsla?|color-mix|[a-z-]*gradient|drop-shadow)\([^)]*)\s*$/i.test(line) ||
          /^\s*[;!}]/.test(text.slice(index + term.length, index + term.length + 3))
        );
      },
    },
    {
      kind: 'a fragment of a reference that the rewrites took out',
      // What a reference's possessive or colon leaves in parentheses once the reference is gone: an
      // opening parenthesis or a comma, then an apostrophe and an s, or a parenthesis and a colon
      pattern: /[(,]['’]s\s|\(:\s/g,
    },
    {
      kind: 'a private host',
      // Cloud Run's, Cloud Functions' and App Engine's hosts, and a cluster's or a VM's internal names
      pattern: /[\w.-]*(?:\.run\.app|\.cloudfunctions\.net|\.appspot\.com|\.svc\.cluster\.local|\.c\.[a-z][\w-]*\.internal)\b/gi,
    },
    {
      kind: 'a Stripe ID',
      // Stripe's IDs mix cases and digits after their prefix; live keys are secrets as well
      pattern: /\b(?:(?:price|prod|plan|coupon|promo|cus|sub|acct|prctbl|plink|whsec)_(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{14,}|(?:sk|pk|rk)_live_\w+)\b/g,
    },
    {
      id: 'private-path',
      kind: "a path into the monorepo's closed-source code",
      // multiuser/, and suserver/ as a path or by name, which a public repo can't follow
      pattern: /(?<![\w.-])(?:multiuser\/|suserver(?![\w-]))/g,
    },
    {
      id: 'internal-email',
      kind: "an address at microQuant's domains",
      pattern: /[\w.%+-]+@microquant\.(?:io|ai)(?![\w-])/gi,
    },
    ...more,
  ];
  for (const rule of rules) {
    if (rule.id !== undefined) rule.allowed = allowed.filter((entry) => entry.rule === rule.id);
  }
  const hidden = variableTerms(variable);
  if (hidden.length > 0) {
    rules.push({
      kind: TERMS_VARIABLE,
      pattern: new RegExp(`(?<!\\w)(?:${hidden.map(escape).join('|')})(?!\\w)`, 'gi'),
      hidden: hidden.map((term) => term.toLowerCase()),
    });
  }
  return rules;
}

const AROUND = 40;
const printable = (/** @type {string} */ text) => text.replace(/\s+/g, ' ').replace(/[^\x20-\x7e]/g, '.');

/**
 * The rules' hits in one file's text, less those the allow-list names. A hidden term is named by its
 * place in the list, and hidden in the text around every hit.
 * @param {string} file
 * @param {string} text
 * @param {Rule[]} rules
 * @returns {Hit[]}
 */
export function scanText(file, text, rules) {
  // The hidden terms, which no hit's text shows, whichever rule it's from
  const terms = rules.find((rule) => rule.hidden !== undefined);
  /** @param {string} context */
  const hide = (context) =>
    terms === undefined ? context : context.replace(new RegExp(terms.pattern.source, 'gi'), (term) => `[term ${(terms.hidden ?? []).indexOf(term.toLowerCase()) + 1}]`);
  /** @type {Hit[]} */
  const hits = [];
  for (const { kind, pattern, hidden, skip, allowed = [] } of rules) {
    for (const match of text.matchAll(pattern)) {
      const [term] = match;
      if (skip?.(text, match.index, term) || isAllowed(file, term, allowed)) continue;
      const shown = hidden === undefined ? term : `term ${hidden.indexOf(term.toLowerCase()) + 1}`;
      const before = text.slice(Math.max(0, match.index - AROUND), match.index);
      const after = text.slice(match.index + term.length, match.index + term.length + AROUND);
      hits.push({ file, kind, term: hide(shown), context: printable(hide(`${before}${hidden === undefined ? term : `[${shown}]`}${after}`)) });
    }
  }
  return hits;
}

/** Whether a file's contents are text: no NUL in its first 8 KiB. @param {Buffer} contents */
const isText = (contents) => !contents.subarray(0, 8192).includes(0);

/**
 * Scans files of a repo, by their paths from its root, as they are in its working tree.
 * @param {{ root: string, files: string[], rules: Rule[] }} options
 * @returns {Hit[]}
 */
export function scanFiles({ root, files, rules }) {
  /** @type {Hit[]} */
  const hits = [];
  for (const file of files) {
    let contents;
    try {
      contents = readFileSync(resolve(root, file));
    } catch {
      continue; // deleted in the working tree
    }
    if (isText(contents)) hits.push(...scanText(file, contents.toString('utf8'), rules));
  }
  return hits;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { repo: { type: 'string' } } });
  if (values.repo === undefined || !/^[\w.-]+\/[\w.-]+$/.test(values.repo)) {
    console.error('Usage: hygiene.mjs --repo <owner/name>, the repo the files are published in');
    process.exit(2);
  }
  const root = commandRoot();
  const files = repoFiles(root);
  const hits = scanFiles({ root, files, rules: hygieneRules(values.repo) });
  if (hits.length > 0) {
    for (const hit of hits) console.error(`${hit.file}: ${hit.kind}: ${hit.term}\n    ${hit.context}`);
    console.error(
      `\n${hits.length} found. A match that belongs, such as the boundary checks' own paths, goes in common/workspace/hygiene-allow.mjs, with its reason; one that isn't the point of its code gets a placeholder instead, such as an address at example.com.`,
    );
    process.exit(1);
  }
  console.log(`The repo's ${files.length} files are clean${variableTerms(process.env[TERMS_VARIABLE]).length > 0 ? '' : `, without ${TERMS_VARIABLE}'s terms, which aren't set`}.`);
}
