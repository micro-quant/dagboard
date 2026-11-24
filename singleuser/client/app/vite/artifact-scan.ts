// The artifact scan: the text that no file of the single-user edition may hold.
// A Vite plugin looks for it in every file a build wrote, and build/release.ts in the
// release folder once sw.js and release.json are in. Both look inside the zips and wheels. It finds:
// - the names that enterprise proto files bring: every name in a package that only they declare,
//   and each type or service they declare in a shared package, as codegen rules them out
//   (common/contracts/README.md), from the list at the path in ARTIFACT_SCAN_NAMES_FILE, which
//   the multi-user side writes from its protos and CI names. A repo without the multi-user
//   edition has no such protos and no list, so without the variable the scan doesn't look for
//   these names, and says so. A path that holds no list fails, so a wrong one can't skip them;
// - the multi-user edition's buckets and domain, and IAP's and GCIP's headers and endpoints;
// - the workspace's enterprise paths (common/workspace/enterprise.mjs), and any source map;
// - the whole words in ARTIFACT_SCAN_TERMS, which a human sets in CI: customer names, internal hosts
//   and project IDs, which a list in the repo would publish. A hit on one
//   names it by its place in the list, and hides it in the text around it.
// The enterprise names that both editions speak on purpose are allowed (SHARED_NAMES), and Firebase
// Auth's endpoints in Firebase's own chunk, which only subscribers' sign-in loads.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { enterprisePaths } from '@microquant/workspace/enterprise.mjs';
import { unzipSync } from 'fflate';
import type { Plugin, ResolvedConfig } from 'vite';
import { FIREBASE_AUTH_ORIGINS, FIREBASE_CHUNK } from './account.ts';
import { REPO_ROOT } from './no-enterprise-modules.ts';

/** The variable that holds the terms the repo can't list: whole words, one per line or comma-separated. */
const TERMS_VARIABLE = 'ARTIFACT_SCAN_TERMS';

/** The variable that holds the path of the list of enterprise names, from the repo's root or absolute. */
const NAMES_VARIABLE = 'ARTIFACT_SCAN_NAMES_FILE';

/** A name from an enterprise proto file that both editions speak by design. */
interface SharedName {
  name: string;
  /** Who speaks it: the monoserver, which serves the app, or a runtime worker, which runs bricks. */
  by: 'monoserver' | 'runtime worker';
  /** The README row that says so. */
  row: string;
}

const ROUTER = 'singleuser/monoserver/README.md, What the router serves';
// A service, and those of its methods that the monoserver serves
const served = (service: string, methods: string[], row: string): SharedName[] =>
  [service, ...methods.map((method) => `${service}/${method}`)].map((name) => ({ name, by: 'monoserver', row }));

/** The names from enterprise proto files that both editions speak by design. Any other name from those files is a hit. */
export const SHARED_NAMES: SharedName[] = [
  ...served('mq.object_store.SimpleObjectStore', ['DeleteObject', 'GetMetadata', 'GetObject', 'ListObjects', 'PutObject'], `${ROUTER}: SimpleObjectStore, on the object store`),
  ...served(
    'mq.faasd.FunctionService',
    [
      'Compute', 'ComputeCode', 'DeleteTmpFunction', 'DescribeCode', 'GetFunction', 'ListFunctions', 'SaveTmpFunction', 'SuggestFunctionCode', 'ValidateSyntax',
    ],
    `${ROUTER}: FunctionService, on the function registry, the runtime hosts and the assistant`,
  ),
  ...served('mq.cluster_interface.ClusterInterfaceService', ['ListRuntimeEnvironmentDetails', 'ListRuntimeEnvironments'], `${ROUTER}: ClusterInterfaceService, on the runtime catalogue`),
  {
    name: 'mq.cluster_interface.RuntimeEnvironmentDetailsList',
    by: 'monoserver',
    row: `${ROUTER}: ClusterInterfaceService, whose ListRuntimeEnvironmentDetails answers with it, as the AI operation list_runtime_environments says`,
  },
  ...served('mq.ai_chat.AiChatService', ['AskQuestion', 'CreateThread', 'GetChatHistory'], `${ROUTER}: AiChatService, on the assistant`),
  { name: 'mq.ai_chat', by: 'monoserver', row: "singleuser/monoserver/README.md, Assistant: Threads, whose errors are in ai-assistant's domain" },
  ...['', '/Compute', '/ComputeTmpFn', '/ExtractTmpFnMetadata', '/ValidateSyntax'].map((method): SharedName => ({
    name: `mq.faasd.WorkerService${method}`,
    by: 'runtime worker',
    row: "common/contracts/README.md, src/runtime-worker.ts: faasd-worker's four WorkerService methods",
  })),
];

const SHARED = new Set(SHARED_NAMES.map(({ name }) => name));

const ENTERPRISE_PATH = 'an enterprise path';

const SIGN_IN_KIND = "IAP's or GCIP's sign-in";

/** The files where a kind of text, or only some of its terms, is allowed, and why. */
const ALLOWED_FILES: { kind: string; terms?: string[]; file: RegExp; why: string }[] = [
  {
    kind: ENTERPRISE_PATH,
    file: /(?:^|\/)microquant_(brickutils|examples)-[^/!]+\.whl!microquant_\1-[^/]+\.dist-info\/METADATA$/,
    why: "The user libraries' READMEs, which their wheels' METADATA carries, named the dev tools in multiuser/dev/ of microQuant's multi-user repository in their earlier releases, whose wheels an environment that pins them still runs",
  },
  {
    kind: SIGN_IN_KIND,
    terms: FIREBASE_AUTH_ORIGINS.map((origin) => new URL(origin).host),
    file: new RegExp(`(?:^|/)assets/${FIREBASE_CHUNK}-[\\w-]+\\.js$`),
    why: "Firebase Auth's SDK, in its own chunk, which only the lazy sign-in module and the sign-in page load, for subscribers (vite/account.ts)",
  },
];

/** What the scan looks for: a global pattern, and the kind of text it finds. */
interface ScanTerm {
  kind: string;
  pattern: RegExp;
  /** For ARTIFACT_SCAN_TERMS': hits name the term by its place in the list, and hide it. */
  hidden?: string[];
  /** For the enterprise names: how many the list gave. */
  names?: number;
}

/** A term found in a file: `archive!entry` inside a zip or a wheel. */
export interface Hit {
  file: string;
  kind: string;
  term: string;
  /** The text around it. */
  context: string;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// A term that isn't part of a longer word, or with `names`, of a longer name
const word = (alternatives: string[], flags: string, { names = false } = {}) =>
  new RegExp(`(?<![\\w${names ? '.' : ''}])(?:${alternatives.join('|')})(?!\\w)`, flags);

/**
 * What the enterprise proto files bring, from the list at `file`, a path from `root` or an absolute
 * one, one name per line, with # comments: the packages only they declare, and the full names of
 * the types and services they declare in a shared package (faasd_cluster's and settings_org's).
 * None without a path, as in a repo without the multi-user edition. A path with no file, or a list
 * with no names, fails, so that a wrong path can't skip the names unseen.
 */
export function enterpriseProtoNames(file: string | undefined, root = REPO_ROOT): string[] {
  if (!file) return [];
  const path = resolve(root, file);
  if (!existsSync(path)) {
    throw new Error(`${NAMES_VARIABLE} is ${file}, and ${path} doesn't exist: set it to the list of enterprise names, or leave it unset`);
  }
  const names = readFileSync(path, 'utf8')
    .split('\n')
    .map((line) => line.split('#', 1)[0]!.trim())
    .filter(Boolean);
  if (names.length === 0) throw new Error(`${NAMES_VARIABLE} is ${file}, whose list holds no names`);
  return names;
}

/** The terms in ARTIFACT_SCAN_TERMS' value. */
export function variableTerms(value = ''): string[] {
  return value
    .split(/[\n,]/)
    .map((term) => term.trim())
    .filter(Boolean);
}

/** IAP's headers, endpoints and sign-in mode, and GCIP's endpoints, which only the multi-user edition's sign-in uses. */
const SIGN_IN = [
  'x-goog-iap-jwt-assertion',
  'x-goog-authenticated-user-email',
  'x-goog-authenticated-user-id',
  '_gcp_iap',
  'gcp-iap-mode',
  'iap.googleapis.com',
  'GCIP_SIGNOUT',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
];

interface ScanOptions {
  /** The repo's root, which a relative path in `namesFile` starts from. Default: REPO_ROOT. */
  root?: string;
  /** ARTIFACT_SCAN_TERMS' value. Default: the environment's. */
  variable?: string;
  /** ARTIFACT_SCAN_NAMES_FILE's value: the list of enterprise names' path. Default: the environment's. */
  namesFile?: string;
}

/** What the scan looks for. */
export function scanTerms({ root = REPO_ROOT, variable = process.env[TERMS_VARIABLE], namesFile = process.env[NAMES_VARIABLE] }: ScanOptions = {}): ScanTerm[] {
  const names = enterpriseProtoNames(namesFile, root);
  // A name, with what follows it: a nested name, or a method
  const proto = names.map((name) => `${escape(name)}(?:\\.\\w+)*(?:\\/\\w+)?`);
  const terms: ScanTerm[] = [
    ...(proto.length > 0 ? [{ kind: 'a name from an enterprise proto file', pattern: word(proto, 'g', { names: true }), names: names.length }] : []),
    { kind: 'a multi-user bucket', pattern: word(['_Authorizations', '_AdminLogs'], 'g') },
    // The domain's addresses, which multi-user's rules name
    { kind: "the multi-user edition's domain", pattern: /@microquant\.io(?![\w-])/gi },
    { kind: SIGN_IN_KIND, pattern: word(SIGN_IN.map(escape), 'gi') },
    { kind: ENTERPRISE_PATH, pattern: new RegExp(`(?<![\\w.-])(?:${enterprisePaths.map(escape).join('|')})`, 'g') },
  ];
  const hidden = variableTerms(variable);
  if (hidden.length > 0) {
    terms.push({ kind: TERMS_VARIABLE, pattern: word(hidden.map(escape), 'gi'), hidden: hidden.map((term) => term.toLowerCase()) });
  }
  return terms;
}

const AROUND = 40;
// The text around a hit, on one line and in printable ASCII
const printable = (text: string) => text.replace(/\s+/g, ' ').replace(/[^\x20-\x7e]/g, '.');

/** The terms in `text`, the contents of `file`, but those that SHARED_NAMES and ALLOWED_FILES allow. */
export function scanText(file: string, text: string, terms: ScanTerm[]): Hit[] {
  const hits: Hit[] = [];
  for (const { kind, pattern, hidden } of terms) {
    const allowed = ALLOWED_FILES.filter((one) => one.kind === kind && one.file.test(file));
    if (allowed.some((one) => one.terms === undefined)) continue;
    for (const match of text.matchAll(pattern)) {
      const [term] = match;
      if (hidden === undefined && SHARED.has(term)) continue;
      if (allowed.some((one) => one.terms?.includes(term.toLowerCase()))) continue;
      const shown = hidden === undefined ? term : `term ${hidden.indexOf(term.toLowerCase()) + 1}`;
      const before = text.slice(Math.max(0, match.index - AROUND), match.index);
      const after = text.slice(match.index + term.length, match.index + term.length + AROUND);
      hits.push({ file, kind, term: shown, context: printable(`${before}${hidden === undefined ? term : `[${shown}]`}${after}`) });
    }
  }
  return hits;
}

/** The files in `dir`, as paths relative to it, sorted. */
function filesIn(dir: string, prefix = ''): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? filesIn(dir, `${prefix}${entry.name}/`) : entry.isFile() ? [`${prefix}${entry.name}`] : []))
    .sort();
}

const ARCHIVE = /\.(zip|whl)$/;

/** The files inside a zip, sorted, or undefined when it isn't one. */
function unzipped(contents: Uint8Array): [string, Uint8Array][] | undefined {
  try {
    return Object.entries(unzipSync(contents))
      .filter(([name]) => !name.endsWith('/'))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  } catch {
    return undefined;
  }
}

/** A file's hits, or when it's a zip or a wheel, those of each file inside it. */
function scanFile(path: string, contents: Uint8Array, terms: ScanTerm[]): Hit[] {
  const hits: Hit[] = path.endsWith('.map') ? [{ file: path, kind: 'a source map', term: path, context: path }] : [];
  // One that isn't a zip is read as it is
  const entries = ARCHIVE.test(path) ? unzipped(contents) : undefined;
  if (entries !== undefined) {
    return [...hits, ...entries.flatMap(([name, inner]) => scanFile(`${path}!${name}`, inner, terms))];
  }
  // Byte for byte, so binary files are read too
  return [...hits, ...scanText(path, Buffer.from(contents.buffer, contents.byteOffset, contents.byteLength).toString('latin1'), terms)];
}

interface FolderScan {
  /** The files scanned, those inside archives not counted. */
  files: number;
  hits: Hit[];
}

/**
 * Scans every file in `dir` but the .br files, which hold the others compressed: the files inside
 * each .zip and .whl, rather than the archive's bytes.
 */
export function scanFolder(dir: string, terms: ScanTerm[]): FolderScan {
  const files = filesIn(dir).filter((path) => !path.endsWith('.br'));
  return { files: files.length, hits: files.flatMap((path) => scanFile(path, readFileSync(join(dir, path)), terms)) };
}

const SHOWN = 50;

/** The hits, one per line, at most SHOWN of them. */
function describeHits(hits: Hit[]): string {
  const lines = hits.slice(0, SHOWN).map(({ file, kind, term, context }) => `${file}: ${kind}, ${term}: ...${context}...`);
  if (hits.length > SHOWN) lines.push(`and ${hits.length - SHOWN} more`);
  return lines.join('\n');
}

/** How many terms ARTIFACT_SCAN_TERMS gave. */
export const variableCount = (terms: ScanTerm[]): number => terms.find((term) => term.hidden !== undefined)?.hidden?.length ?? 0;

/** The log's line for them. */
export const termsRead = (count: number) => `The artifact scan read ${count} term${count === 1 ? '' : 's'} from ${TERMS_VARIABLE}.`;

/** How many enterprise names the list in ARTIFACT_SCAN_NAMES_FILE gave, or undefined without the variable. */
export const nameCount = (terms: ScanTerm[]): number | undefined => terms.find((term) => term.names !== undefined)?.names;

/** The log's line for them. */
export const namesRead = (count: number | undefined) =>
  count === undefined
    ? `${NAMES_VARIABLE} isn't set, so the artifact scan doesn't look for the names that the enterprise protos bring.`
    : `The artifact scan read ${count} enterprise name${count === 1 ? '' : 's'} from the list in ${NAMES_VARIABLE}.`;

/** Fails with the hits, when there are any. */
export function failOnHits(where: string, { hits }: FolderScan): void {
  if (hits.length > 0) {
    throw new Error(`${where} holds text that the single-user edition must not ship:\n${describeHits(hits)}`);
  }
}

/** Fails the build on any hit in the files it wrote, those of the workers and the copied assets included. */
export function artifactScan(options: ScanOptions = {}): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'microquant:artifact-scan',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    // After the other plugins have written theirs, such as the Pyodide host's assets
    writeBundle: {
      order: 'post',
      sequential: true,
      handler(output) {
        const dir = output.dir ?? resolve(config.root, config.build.outDir);
        try {
          const terms = scanTerms(options);
          config.logger.info(termsRead(variableCount(terms)));
          config.logger.info(namesRead(nameCount(terms)));
          failOnHits(dir, scanFolder(dir, terms));
        } catch (err) {
          this.error(err instanceof Error ? err.message : String(err));
        }
      },
    },
  };
}
