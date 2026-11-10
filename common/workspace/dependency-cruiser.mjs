// Import boundaries for common/ and singleuser/, for suserver/, the single-user edition's
// closed-source server side, and for pro/, the closed-source paid side, checked by
// dependency-cruiser on resolved paths, so relative paths, path aliases and packages linked into
// multiuser/ are all caught. Run it from the repo root: npm run check:boundaries
import { workspace } from './packages.mjs';
import { enterprisePackages } from './enterprise.mjs';
import { firebaseAuthFiles, firebaseAuthPackages } from './firebase-auth.mjs';
import { highchartsPackages, highchartsWidgets as highchartsWidgetsPackage } from './highcharts.mjs';

/** @param {string} s */
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A package name, installed (in any node_modules) or unresolved (as written in the import).
const packages = enterprisePackages(process.cwd())
  .map((n) => (n.endsWith('/') ? `${escape(n)}[^/]+` : escape(n)))
  .join('|');
const enterprisePackage = `(^|/)node_modules/(${packages})(/|$)|^(${packages})(/|$)`;

// Firebase's packages, installed or unresolved, and the app's files that may import them.
const firebase = firebaseAuthPackages
  .map((n) => (n.endsWith('/') ? `${escape(n)}[^/]+` : escape(n)))
  .join('|');
const firebasePackage = `(^|/)node_modules/(${firebase})(/|$)|^(${firebase})(/|$)`;
const firebaseFiles = firebaseAuthFiles.map((f) => `^${escape(f)}${f.endsWith('/') ? '' : '$'}`).join('|');

// Highcharts' packages, installed or unresolved, and multi-user's package of its widgets, by name.
// Resolved, the widgets are in multiuser/, which no-multiuser keeps out too.
const highcharts = highchartsPackages
  .map((n) => (n.endsWith('/') ? `${escape(n)}[^/]+` : escape(n)))
  .join('|');
const highchartsPackage = `(^|/)node_modules/(${highcharts})(/|$)|^(${highcharts})(/|$)`;
const highchartsWidgets = `(^|/)node_modules/${escape(highchartsWidgetsPackage)}(/|$)|^${escape(highchartsWidgetsPackage)}(/|$)`;

// Throwaway code that the workspace leaves out.
const spikes = '^singleuser/spikes/';

// The UI libraries that @microquant/model never imports, installed or unresolved.
const ui = 'react|react-dom|@mantine/[^/]+|@emotion/[^/]+|@tabler/[^/]+';
const uiPackage = `(^|/)node_modules/(${ui})(/|$)|^(${ui})(/|$)`;

// For each workspace package, the others that its package.json doesn't list, which it never imports:
// the tests a change needs follow these lists (affected-packages.mjs).
const members = workspace(process.cwd()).packages;
const folders = (/** @type {typeof members} */ list) => `^(${list.map((p) => escape(p.location)).join('|')})/`;
/** @type {import('dependency-cruiser').IForbiddenRuleType[]} */
const undeclared = members.flatMap((from) => {
  const others = members.filter((to) => to !== from && !from.dependencies.includes(to.name));
  const nested = members.filter((p) => p !== from && p.location.startsWith(`${from.location}/`));
  if (others.length === 0) return [];
  return [
    {
      name: 'declared-workspace-deps',
      comment:
        `${from.name} imports another workspace package, by name or by path, only when its ` +
        "package.json lists it: CI tests a package when a package it lists changes.",
      severity: 'error',
      from: { path: `^${escape(from.location)}/`, ...(nested.length > 0 ? { pathNot: folders(nested) } : {}) },
      to: { path: folders(others), pathNot: `^${escape(from.location)}/` },
    },
  ];
});

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'no-multiuser',
      comment: 'common/, singleuser/, suserver/ and pro/ never import multi-user code.',
      severity: 'error',
      from: { path: '^(common|singleuser|suserver|pro)/', pathNot: spikes },
      to: { path: '^multiuser/' },
    },
    {
      name: 'open-source-not-to-suserver',
      comment:
        'common/ and singleuser/ will be open source, so they never import suserver/, the ' +
        "single-user edition's closed-source server side.",
      severity: 'error',
      from: { path: '^(common|singleuser)/' },
      to: { path: '^suserver/' },
    },
    {
      name: 'open-source-not-to-pro',
      comment:
        'common/ and singleuser/ will be open source, so they never import pro/, the closed-source ' +
        "paid side: a build whose tree has it takes its module for the app's #paid import.",
      severity: 'error',
      from: { path: '^(common|singleuser)/' },
      to: { path: '^pro/' },
    },
    {
      name: 'pro-not-to-suserver',
      comment: "pro/ is the paid side that both editions' clients use, so it never imports suserver/.",
      severity: 'error',
      from: { path: '^pro/' },
      to: { path: '^suserver/' },
    },
    {
      name: 'suserver-only-contracts',
      comment:
        "Of common/, singleuser/ and pro/, suserver/ imports only the contracts, the shared ones and " +
        "the paid side's, which the clients read too, the workspace's shared config, and " +
        "@microquant/mcp's endpoint and its tests, which the account service's hosted MCP endpoint " +
        "serves: none of the clients' packages.",
      severity: 'error',
      from: { path: '^suserver/' },
      to: {
        path: '^(common|singleuser|pro)/',
        pathNot: '^common/(contracts|workspace)/|^pro/contracts/|^singleuser/mcp/src/endpoint(-testing)?\\.ts$',
      },
    },
    {
      name: 'no-enterprise-packages',
      comment:
        'common/ and singleuser/ never import enterprise packages: those in multiuser/, and the ' +
        'third-party ones listed in enterprise.mjs.',
      severity: 'error',
      from: { path: '^(common|singleuser)/', pathNot: spikes },
      to: { path: enterprisePackage, pathNot: firebasePackage },
    },
    {
      name: 'firebase-sign-in-only',
      comment:
        "Firebase's packages are enterprise packages, but for subscribers' sign-in in the " +
        "single-user app: only its lazy sign-in module and its sign-in page import them, so free " +
        'use loads none of it (firebase-auth.mjs).',
      severity: 'error',
      from: { path: '^(common|singleuser)/', pathNot: `${spikes}|${firebaseFiles}` },
      to: { path: firebasePackage },
    },
    {
      name: 'common-not-to-singleuser',
      comment: 'common/ is shared by both editions, so it never imports the single-user edition.',
      severity: 'error',
      from: { path: '^common/' },
      to: { path: '^singleuser/' },
    },
    {
      name: 'model-no-ui',
      comment:
        '@microquant/model is the dagboard model with no UI: it never imports React, ' +
        'Mantine or a .tsx file.',
      severity: 'error',
      from: { path: '^common/client/model/src/' },
      to: { path: `${uiPackage}|\\.tsx$` },
    },
    {
      name: 'model-only-contracts',
      comment:
        'Of the workspace packages, @microquant/model imports only the contracts: the other ' +
        'client packages build on it.',
      severity: 'error',
      from: { path: '^common/client/model/src/' },
      to: { path: '^(common|singleuser)/', pathNot: '^common/(client/model|contracts)/' },
    },
    {
      name: 'ui-kit-layers',
      comment:
        'Of the workspace packages, @microquant/ui-kit imports only the model and the contracts: ' +
        'api-core and ui-core build on it.',
      severity: 'error',
      from: { path: '^common/client/ui-kit/src/' },
      to: { path: '^(common|singleuser)/', pathNot: '^common/(client/(model|ui-kit)|contracts)/' },
    },
    {
      name: 'widgets-layers',
      comment:
        'Of the workspace packages, @microquant/widgets imports only the model, ui-kit and the ' +
        "contracts: ui-core builds on it, and gives it the app's state through its contexts.",
      severity: 'error',
      from: { path: '^common/client/widgets/src/' },
      to: {
        path: '^(common|singleuser)/',
        pathNot: '^common/(client/(model|ui-kit|widgets)|contracts)/',
      },
    },
    {
      name: 'no-highcharts',
      comment:
        "Nothing here imports Highcharts or the Highcharts widgets: those are multi-user's, in " +
        "multiuser/extensions/, and reach studio as microQuant's Highcharts extension where an org " +
        'installed it. The default widgets and the single-user app ship none, so that they need no ' +
        'Highcharts licence.',
      severity: 'error',
      from: { path: '^(common|singleuser|suserver)/', pathNot: spikes },
      to: { path: `${highchartsPackage}|${highchartsWidgets}` },
    },
    {
      name: 'widget-sdk-layers',
      comment:
        "Of the workspace packages, @microquant/widget-sdk imports only the contracts: outside widget " +
        "packages bundle it, and ui-core frames them with its host.",
      severity: 'error',
      from: { path: '^common/client/widget-sdk/(src|build|harness|examples)/' },
      to: { path: '^(common|singleuser)/', pathNot: '^common/(client/widget-sdk|contracts)/' },
    },
    {
      name: 'ui-core-layers',
      comment:
        'Of the workspace packages, @microquant/ui-core imports only the model, ui-kit, api-core, ' +
        'the widgets, the widget SDK and the contracts.',
      severity: 'error',
      from: { path: '^common/client/ui-core/src/' },
      to: {
        path: '^(common|singleuser)/',
        pathNot: '^common/(client/(model|ui-kit|api-core|ui-core|widgets|widget-sdk)|contracts)/',
      },
    },
    {
      name: 'ui-core-on-top',
      comment:
        'Only the editions and @microquant/app-shell import @microquant/ui-core: no other shared ' +
        'package builds on it.',
      severity: 'error',
      from: { path: '^common/', pathNot: '^common/client/(ui-core|app-shell)/' },
      to: { path: '^common/client/ui-core/' },
    },
    {
      name: 'app-shell-layers',
      comment:
        'Of the workspace packages, @microquant/app-shell imports only ui-core and what ui-core ' +
        "imports: what is an edition's own, such as the samples, the monoserver or the Pyodide " +
        "host, comes through ui-core's shell slots.",
      severity: 'error',
      from: { path: '^common/client/app-shell/src/' },
      to: {
        path: '^(common|singleuser)/',
        pathNot: '^common/(client/(model|ui-kit|api-core|ui-core|widgets|widget-sdk|app-shell)|contracts)/',
      },
    },
    {
      name: 'app-shell-on-top',
      comment: 'Only the editions import @microquant/app-shell: no shared package builds on it.',
      severity: 'error',
      from: { path: '^common/', pathNot: '^common/client/app-shell/' },
      to: { path: '^common/client/app-shell/' },
    },
    ...undeclared,
    {
      name: 'no-unresolvable',
      comment: "An import that can't be resolved can't be checked against the rules above.",
      severity: 'error',
      from: { path: '^(common|singleuser|suserver)/', pathNot: spikes },
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Type-only imports count too.
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'browser', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
  },
};
