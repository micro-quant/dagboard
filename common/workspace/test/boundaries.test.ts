// The boundary check (dependency-cruiser.mjs) fails on each kind of forbidden import and passes on
// clean code. Each case runs it on a small tree laid out like the repo, as npm run check:boundaries
// runs it on the real one.
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { json, node, tree } from '../test-tree.mjs';

const depcruise = fileURLToPath(
  new URL('../../../node_modules/dependency-cruiser/bin/dependency-cruiser.mjs', import.meta.url),
);
const config = fileURLToPath(new URL('../dependency-cruiser.mjs', import.meta.url));

// Each case starts dependency-cruiser in its own process, side by side with the others, which can
// pass Vitest's 5 s on a CI runner.
const TIMEOUT = 30_000;

const check = (files: Record<string, string>) =>
  node(depcruise, ['--config', config, 'common', 'singleuser', 'suserver', 'pro'], tree({ ...base, ...files }));

// Clean code in both areas, enterprise code next to them, and installed packages.
const base = {
  'common/client/model/package.json': json({ name: '@microquant/model', exports: './src/index.ts' }),
  'common/client/model/src/index.ts': "export { round } from './round.ts';\n",
  'common/client/model/src/round.ts': 'export const round = (x: number) => Math.round(x);\n',
  'singleuser/monoserver/src/index.ts': "export const ready = true;\n",
  'suserver/account/src/index.ts': 'export const service = true;\n',
  'pro/contracts/src/index.ts': 'export const offers = {};\n',
  'multiuser/studio/package.json': json({ name: 'frontend' }),
  'multiuser/studio/src/api.ts': 'export const api = {};\n',
  'multiuser/client/ui-enterprise/package.json': json({ name: '@microquant/ui-enterprise' }),
  'node_modules/@microquant/model': '-> ../../common/client/model',
  'node_modules/zod/package.json': json({ name: 'zod', main: 'index.js' }),
  'node_modules/zod/index.js': 'module.exports = {};\n',
  'node_modules/@grpc/grpc-js/package.json': json({ name: '@grpc/grpc-js', main: 'index.js' }),
  'node_modules/@grpc/grpc-js/index.js': 'module.exports = {};\n',
  'node_modules/frontend': '-> ../multiuser/studio',
  'node_modules/react/package.json': json({ name: 'react', main: 'index.js' }),
  'node_modules/react/index.js': 'module.exports = {};\n',
  'node_modules/highcharts/package.json': json({ name: 'highcharts', main: 'highcharts.js' }),
  'node_modules/highcharts/highcharts.js': 'module.exports = {};\n',
  'node_modules/highcharts/modules/stock.js': 'module.exports = {};\n',
  'node_modules/@firebase/auth/package.json': json({ name: '@firebase/auth', main: 'index.js' }),
  'node_modules/@firebase/auth/index.js': 'module.exports = {};\n',
};

// Multi-user's package of the Highcharts widgets, installed.
const highcharts = {
  'multiuser/extensions/highcharts/package.json': json({
    name: '@microquant/widgets-highcharts',
    exports: { '.': './src/index.ts' },
  }),
  'multiuser/extensions/highcharts/src/index.ts': 'export const highchartsWidgets = [];\n',
  'node_modules/@microquant/widgets-highcharts': '-> ../../multiuser/extensions/highcharts',
};

test('passes on clean code', async () => {
  const { code, output } = await check({
    'singleuser/client/src/main.ts': [
      "import { join } from 'node:path';",
      "import { round } from '@microquant/model';",
      "import { z } from 'zod';",
      "import { ready } from '../../monoserver/src/index.ts';",
      "import '../../../common/client/model/src/round.ts';",
      'export default [join, round, z, ready];',
      '',
    ].join('\n'),
    // The spikes are left out of the workspace.
    'singleuser/spikes/engine/src/x.ts': "import '../../../../multiuser/studio/src/api.ts';\n",
  });
  expect(output).toContain('no dependency violations found');
  expect(code).toBe(0);
}, TIMEOUT);

test("passes on Firebase's sign-in in the app's sign-in module and page", async () => {
  const { code, output } = await check({
    'singleuser/client/app/src/account/firebase.ts': "import { getAuth } from '@firebase/auth';\nexport default getAuth;\n",
    'singleuser/client/app/src/account-sign-in/main.ts': "import { getAuth } from '@firebase/auth';\nexport default getAuth;\n",
  });
  expect(output).toContain('no dependency violations found');
  expect(code).toBe(0);
}, TIMEOUT);

// The shared app shell, on ui-core.
const shell = {
  'common/client/ui-core/package.json': json({ name: '@microquant/ui-core', exports: { './*': './src/*' } }),
  'common/client/ui-core/src/page.tsx': 'export const Page = () => null;\n',
  'node_modules/@microquant/ui-core': '-> ../../common/client/ui-core',
  'common/client/app-shell/package.json': json({ name: '@microquant/app-shell', exports: { './*': './src/*' } }),
  'common/client/app-shell/src/home.tsx': "export { Page as Home } from '@microquant/ui-core/page.tsx';\n",
  'node_modules/@microquant/app-shell': '-> ../../common/client/app-shell',
};

test('passes on ui-core in the app shell, and the app shell in an edition', async () => {
  const { code, output } = await check({
    ...shell,
    'singleuser/client/src/main.tsx': [
      "import { Home } from '@microquant/app-shell/home.tsx';",
      "import { Page } from '@microquant/ui-core/page.tsx';",
      'export default [Home, Page];',
      '',
    ].join('\n'),
  });
  expect(output).toContain('no dependency violations found');
  expect(code).toBe(0);
}, TIMEOUT);

// The workspace of the cases on undeclared workspace packages: mcp lists only the model.
const listed = {
  'package.json': json({ workspaces: ['common/client/*', 'common/contracts', 'singleuser/*'] }),
  'common/contracts/package.json': json({ name: '@microquant/contracts', exports: './src/index.ts' }),
  'common/contracts/src/index.ts': 'export const id = 1;\n',
  'node_modules/@microquant/contracts': '-> ../../common/contracts',
  'singleuser/mcp/package.json': json({ name: '@microquant/mcp', dependencies: { '@microquant/model': '*' } }),
};

test('passes on imports of the workspace packages that the package.json lists', async () => {
  const { code, output } = await check({
    ...listed,
    'singleuser/mcp/src/main.ts': [
      "import { round } from '@microquant/model';",
      "import '../../../common/client/model/src/round.ts';",
      "import { id } from '../../../common/contracts/src/index.ts';",
      'export default [round, id];',
      '',
    ].join('\n'),
    'singleuser/mcp/package.json': json({ name: '@microquant/mcp', devDependencies: { '@microquant/model': '*', '@microquant/contracts': '*' } }),
  });
  expect(output).toContain('no dependency violations found');
  expect(code).toBe(0);
}, TIMEOUT);

// The single-user edition's closed-source server side, which reads the contracts.
const suserver = {
  'common/contracts/package.json': json({ name: '@microquant/contracts', exports: './src/index.ts' }),
  'common/contracts/src/index.ts': 'export const id = 1;\n',
  'node_modules/@microquant/contracts': '-> ../../common/contracts',
  'suserver/account/package.json': json({ name: '@microquant/account', exports: './src/index.ts', dependencies: { '@microquant/contracts': '*' } }),
  'suserver/account/src/index.ts': 'export const service = true;\n',
  'node_modules/@microquant/account': '-> ../../suserver/account',
};

test('passes on the contracts in suserver/', async () => {
  const { code, output } = await check({
    ...suserver,
    'suserver/account/src/main.ts': [
      "import { id } from '@microquant/contracts';",
      "import { service } from './index.ts';",
      'export default [id, service];',
      '',
    ].join('\n'),
  });
  expect(output).toContain('no dependency violations found');
  expect(code).toBe(0);
}, TIMEOUT);

// The closed-source paid side: its contracts, which suserver/ reads, and its part of the app.
const pro = {
  ...suserver,
  'pro/contracts/package.json': json({ name: '@microquant/pro-contracts', exports: './src/index.ts', dependencies: { '@microquant/contracts': '*' } }),
  'pro/contracts/src/index.ts': "import { id } from '@microquant/contracts';\nexport const offers = { pro: id };\n",
  'node_modules/@microquant/pro-contracts': '-> ../../pro/contracts',
  'pro/app/package.json': json({ name: '@microquant/pro-app', exports: './src/index.ts', dependencies: { '@microquant/pro-contracts': '*' } }),
  'pro/app/src/index.ts': "import { offers } from '@microquant/pro-contracts';\nexport const PAID = { offers };\n",
  'node_modules/@microquant/pro-app': '-> ../../pro/app',
};

test("passes on suserver/ reading the paid side's contracts", async () => {
  const { code, output } = await check({
    ...pro,
    'suserver/account/package.json': json({
      name: '@microquant/account',
      exports: './src/index.ts',
      dependencies: { '@microquant/contracts': '*', '@microquant/pro-contracts': '*' },
    }),
    'suserver/account/src/main.ts': "import { offers } from '@microquant/pro-contracts';\nexport default offers;\n",
  });
  expect(output).toContain('no dependency violations found');
  expect(code).toBe(0);
}, TIMEOUT);

// files adds to the tree what the case's import needs.
type Case = {
  what: string;
  file: string;
  code: string;
  files?: Record<string, string>;
  rule: string;
};

describe('fails on', () => {
  test.concurrent.each<Case>([
    {
      what: 'a relative import of multi-user code',
      file: 'singleuser/monoserver/src/a.ts',
      code: "import { api } from '../../../multiuser/studio/src/api.ts';\nexport default api;\n",
      rule: 'no-multiuser',
    },
    {
      what: 'a type-only import of multi-user code',
      file: 'common/client/model/src/a.ts',
      code: "import type { api } from '../../../../multiuser/studio/src/api';\nexport type A = typeof api;\n",
      rule: 'no-multiuser',
    },
    {
      what: 'a dynamic import of multi-user code',
      file: 'singleuser/monoserver/src/a.ts',
      code: "export const load = () => import('../../../multiuser/studio/src/api.ts');\n",
      rule: 'no-multiuser',
    },
    {
      what: 'a package linked to multi-user code',
      file: 'singleuser/monoserver/src/a.ts',
      code: "import 'frontend/src/api.ts';\n",
      rule: 'no-multiuser',
    },
    {
      what: 'an enterprise package from multiuser/, even when not installed',
      file: 'singleuser/client/src/a.ts',
      code: "import { Login } from '@microquant/ui-enterprise';\nexport default Login;\n",
      rule: 'no-enterprise-packages',
    },
    {
      what: 'an enterprise third-party package',
      file: 'common/client/model/src/a.ts',
      code: "import * as grpc from '@grpc/grpc-js';\nexport default grpc;\n",
      rule: 'no-enterprise-packages',
    },
    {
      what: "Firebase's sign-in outside the app's sign-in module and page",
      file: 'singleuser/client/app/src/account/session.ts',
      code: "import { getAuth } from '@firebase/auth';\nexport default getAuth;\n",
      rule: 'firebase-sign-in-only',
    },
    {
      what: "Firebase's sign-in in a file whose name starts like the sign-in module's",
      file: 'singleuser/client/app/src/account/firebase.ts.bak.ts',
      code: "import { getAuth } from '@firebase/auth';\nexport default getAuth;\n",
      rule: 'firebase-sign-in-only',
    },
    {
      what: "Firebase's sign-in in common/",
      file: 'common/client/model/src/a.ts',
      code: "import { getAuth } from '@firebase/auth';\nexport default getAuth;\n",
      rule: 'firebase-sign-in-only',
    },
    {
      what: 'single-user code imported by common/',
      file: 'common/client/model/src/a.ts',
      code: "import { ready } from '../../../../singleuser/monoserver/src/index.ts';\nexport default ready;\n",
      rule: 'common-not-to-singleuser',
    },
    {
      what: 'React imported by model',
      file: 'common/client/model/src/a.ts',
      code: "import { useState } from 'react';\nexport default useState;\n",
      rule: 'model-no-ui',
    },
    {
      what: 'a .tsx file imported by model',
      file: 'common/client/model/src/a.ts',
      code: "import { View } from './view.tsx';\nexport default View;\n",
      files: { 'common/client/model/src/view.tsx': 'export const View = () => null;\n' },
      rule: 'model-no-ui',
    },
    {
      what: 'a workspace package other than the contracts imported by model',
      file: 'common/client/model/src/a.ts',
      code: "import { port } from '@microquant/api-core';\nexport default port;\n",
      files: {
        'common/client/api-core/package.json': json({
          name: '@microquant/api-core',
          exports: './src/index.ts',
        }),
        'common/client/api-core/src/index.ts': 'export const port = {};\n',
        'node_modules/@microquant/api-core': '-> ../../common/client/api-core',
      },
      rule: 'model-only-contracts',
    },
    {
      what: 'a workspace package other than the model and the contracts imported by ui-kit',
      file: 'common/client/ui-kit/src/a.ts',
      code: "import { port } from '@microquant/api-core';\nexport default port;\n",
      files: {
        'common/client/api-core/package.json': json({
          name: '@microquant/api-core',
          exports: './src/index.ts',
        }),
        'common/client/api-core/src/index.ts': 'export const port = {};\n',
        'node_modules/@microquant/api-core': '-> ../../common/client/api-core',
      },
      rule: 'ui-kit-layers',
    },
    {
      what: 'a workspace package outside its layers imported by ui-core',
      file: 'common/client/ui-core/src/a.ts',
      code: "import config from '@microquant/workspace/eslint.config.mjs';\nexport default config;\n",
      files: {
        'common/workspace/package.json': json({
          name: '@microquant/workspace',
          exports: { './eslint.config.mjs': './eslint.config.mjs' },
        }),
        'common/workspace/eslint.config.mjs': 'export default [];\n',
        'node_modules/@microquant/workspace': '-> ../../common/workspace',
      },
      rule: 'ui-core-layers',
    },
    {
      what: 'a workspace package other than the model, ui-kit and the contracts imported by the widgets',
      file: 'common/client/widgets/src/a.ts',
      code: "import { port } from '@microquant/api-core';\nexport default port;\n",
      files: {
        'common/client/api-core/package.json': json({
          name: '@microquant/api-core',
          exports: './src/index.ts',
        }),
        'common/client/api-core/src/index.ts': 'export const port = {};\n',
        'node_modules/@microquant/api-core': '-> ../../common/client/api-core',
      },
      rule: 'widgets-layers',
    },
    {
      what: 'ui-core imported by the widgets',
      file: 'common/client/widgets/src/a.ts',
      code: "import { Page } from '@microquant/ui-core/page.tsx';\nexport default Page;\n",
      files: {
        'common/client/ui-core/package.json': json({
          name: '@microquant/ui-core',
          exports: { './*': './src/*' },
        }),
        'common/client/ui-core/src/page.tsx': 'export const Page = () => null;\n',
        'node_modules/@microquant/ui-core': '-> ../../common/client/ui-core',
      },
      rule: 'widgets-layers',
    },
    {
      what: 'ui-core imported by another workspace package',
      file: 'common/client/api-core/src/a.ts',
      code: "import { Page } from '@microquant/ui-core/page.tsx';\nexport default Page;\n",
      files: {
        'common/client/ui-core/package.json': json({
          name: '@microquant/ui-core',
          exports: { './*': './src/*' },
        }),
        'common/client/ui-core/src/page.tsx': 'export const Page = () => null;\n',
        'node_modules/@microquant/ui-core': '-> ../../common/client/ui-core',
      },
      rule: 'ui-core-on-top',
    },
    {
      what: 'a workspace package outside its layers imported by the app shell',
      file: 'common/client/app-shell/src/a.ts',
      code: "import { ready } from '../../../../singleuser/monoserver/src/index.ts';\nexport default ready;\n",
      files: shell,
      rule: 'app-shell-layers',
    },
    {
      what: 'the app shell imported by ui-core',
      file: 'common/client/ui-core/src/a.ts',
      code: "import { Home } from '@microquant/app-shell/home.tsx';\nexport default Home;\n",
      files: shell,
      rule: 'app-shell-on-top',
    },
    {
      what: 'the app shell imported by another workspace package',
      file: 'common/client/api-core/src/a.ts',
      code: "import { Home } from '@microquant/app-shell/home.tsx';\nexport default Home;\n",
      files: shell,
      rule: 'app-shell-on-top',
    },
    {
      what: 'Highcharts imported by the shared widgets',
      file: 'common/client/widgets/src/a.ts',
      code: "import * as Highcharts from 'highcharts';\nexport default Highcharts;\n",
      rule: 'no-highcharts',
    },
    {
      what: "a type-only import of Highcharts' module in the single-user app",
      file: 'singleuser/client/src/a.ts',
      code: "import type stock from 'highcharts/modules/stock';\nexport type A = typeof stock;\n",
      rule: 'no-highcharts',
    },
    {
      what: "Highcharts' React component, even when not installed",
      file: 'common/client/ui-core/src/a.ts',
      code: "import { HighchartsReact } from 'highcharts-react-official';\nexport default HighchartsReact;\n",
      rule: 'no-highcharts',
    },
    {
      what: "multi-user's Highcharts widgets imported by the single-user app, even when not installed",
      file: 'singleuser/client/src/a.ts',
      code: "export const load = () => import('@microquant/widgets-highcharts');\n",
      rule: 'no-highcharts',
    },
    {
      what: "multi-user's Highcharts widgets imported by the shared widgets",
      file: 'common/client/widgets/src/a.ts',
      code: "export const load = () => import('@microquant/widgets-highcharts');\n",
      files: highcharts,
      rule: 'no-multiuser',
    },
    {
      what: "a workspace package that the importer's package.json doesn't list",
      file: 'singleuser/mcp/src/a.ts',
      code: "import { id } from '@microquant/contracts';\nexport default id;\n",
      files: listed,
      rule: 'declared-workspace-deps',
    },
    {
      what: "a workspace package's file, by path, that the importer's package.json doesn't list",
      file: 'singleuser/mcp/src/a.ts',
      code: "import { id } from '../../../common/contracts/src/index.ts';\nexport default id;\n",
      files: listed,
      rule: 'declared-workspace-deps',
    },
    {
      what: 'suserver/, closed source, imported by the single-user edition by name',
      file: 'singleuser/client/src/a.ts',
      code: "import { service } from '@microquant/account';\nexport default service;\n",
      files: suserver,
      rule: 'open-source-not-to-suserver',
    },
    {
      what: 'suserver/ imported by shared code by path',
      file: 'common/client/model/src/a.ts',
      code: "import { service } from '../../../../suserver/account/src/index.ts';\nexport default service;\n",
      files: suserver,
      rule: 'open-source-not-to-suserver',
    },
    {
      what: "a client package imported by suserver/, which reads only the contracts",
      file: 'suserver/account/src/a.ts',
      code: "import { round } from '@microquant/model';\nexport default round;\n",
      files: suserver,
      rule: 'suserver-only-contracts',
    },
    {
      what: 'the single-user edition imported by suserver/ by path',
      file: 'suserver/account/src/a.ts',
      code: "import { ready } from '../../../singleuser/monoserver/src/index.ts';\nexport default ready;\n",
      files: suserver,
      rule: 'suserver-only-contracts',
    },
    {
      what: 'multi-user code imported by suserver/',
      file: 'suserver/account/src/a.ts',
      code: "import { api } from '../../../multiuser/studio/src/api.ts';\nexport default api;\n",
      files: suserver,
      rule: 'no-multiuser',
    },
    {
      what: 'pro/, closed source, imported by the single-user edition by name',
      file: 'singleuser/client/src/a.ts',
      code: "import { PAID } from '@microquant/pro-app';\nexport default PAID;\n",
      files: pro,
      rule: 'open-source-not-to-pro',
    },
    {
      what: "pro/'s contracts imported by shared code by path",
      file: 'common/client/model/src/a.ts',
      code: "import { offers } from '../../../../pro/contracts/src/index.ts';\nexport default offers;\n",
      files: pro,
      rule: 'open-source-not-to-pro',
    },
    {
      what: "pro/'s part of the app imported by suserver/, which reads only its contracts",
      file: 'suserver/account/src/a.ts',
      code: "import { PAID } from '../../../pro/app/src/index.ts';\nexport default PAID;\n",
      files: pro,
      rule: 'suserver-only-contracts',
    },
    {
      what: 'suserver/ imported by pro/',
      file: 'pro/app/src/a.ts',
      code: "import { service } from '../../../suserver/account/src/index.ts';\nexport default service;\n",
      files: pro,
      rule: 'pro-not-to-suserver',
    },
    {
      what: 'multi-user code imported by pro/',
      file: 'pro/contracts/src/a.ts',
      code: "import { api } from '../../../multiuser/studio/src/api.ts';\nexport default api;\n",
      files: pro,
      rule: 'no-multiuser',
    },
    {
      what: "an import that can't be resolved",
      file: 'singleuser/client/src/a.ts',
      code: "import { x } from './missing.ts';\nexport default x;\n",
      rule: 'no-unresolvable',
    },
  ])('$what', async ({ file, code: source, files, rule }) => {
    const { code, output } = await check({ ...files, [file]: source });
    expect(output).toContain(`error ${rule}: ${file} → `);
    expect(code).not.toBe(0);
  }, TIMEOUT);
});
