// The manifest check (check-manifests.mjs) fails on each way a package.json can declare an
// enterprise package, and passes on clean manifests.
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { checkManifests } from '../check-manifests.mjs';
import { json, node, tree } from '../test-tree.mjs';

// Clean manifests in the root and both areas, and enterprise packages next to them.
const base = {
  'package.json': json({ private: true, devDependencies: { typescript: '~5.9.3' } }),
  'common/client/model/package.json': json({ name: '@microquant/model', dependencies: { zod: '^3.24.1' } }),
  'singleuser/client/package.json': json({
    name: '@microquant/solo',
    dependencies: { '@microquant/model': '*', react: '^18.2.0', model: 'file:../../common/client/model' },
  }),
  'multiuser/studio/package.json': json({ name: 'frontend' }),
  'multiuser/client/ui-enterprise/package.json': json({ name: '@microquant/ui-enterprise' }),
  'suserver/account/package.json': json({ name: '@microquant/account', dependencies: { '@microquant/contracts': '*' } }),
  'pro/contracts/package.json': json({ name: '@microquant/pro-contracts', dependencies: { '@microquant/contracts': '*' } }),
};

const check = (files: Record<string, string>) => checkManifests(tree({ ...base, ...files }));

test('passes on clean manifests', () => {
  expect(
    check({
      // The spikes and installed packages are left out.
      'singleuser/spikes/engine/package.json': json({ dependencies: { frontend: '*' } }),
      'common/client/model/node_modules/x/package.json': json({ dependencies: { '@grpc/grpc-js': '*' } }),
      // Multi-user's Highcharts widgets, outside common/ and singleuser/, may declare Highcharts
      'multiuser/extensions/highcharts/package.json': json({
        name: '@microquant/widgets-highcharts',
        peerDependencies: { highcharts: '^12.1.2', 'highcharts-react-official': '^3.2.1' },
        devDependencies: { highcharts: '12.1.2' },
      }),
      // The app may declare Firebase's sign-in packages, for subscribers
      'singleuser/client/app/package.json': json({
        name: '@microquant/app',
        dependencies: { '@firebase/app': '0.16.2', '@firebase/auth': '1.13.6' },
      }),
    }),
  ).toEqual([]);
});

describe('fails on', () => {
  test.each([
    {
      what: 'a package from multiuser/',
      file: 'singleuser/client/package.json',
      manifest: { dependencies: { frontend: '^1.0.0' } },
      problem: 'singleuser/client/package.json: dependencies.frontend: frontend is an enterprise package',
    },
    {
      what: 'a scoped package from multiuser/, as a dev dependency',
      file: 'common/client/ui-kit/package.json',
      manifest: { devDependencies: { '@microquant/ui-enterprise': '*' } },
      problem:
        'common/client/ui-kit/package.json: devDependencies.@microquant/ui-enterprise: @microquant/ui-enterprise is an enterprise package',
    },
    {
      what: 'a package in an enterprise third-party scope, as a peer dependency',
      file: 'common/client/model/package.json',
      manifest: { peerDependencies: { '@google-cloud/storage': '^7' } },
      problem:
        'common/client/model/package.json: peerDependencies.@google-cloud/storage: @google-cloud/storage is an enterprise package',
    },
    {
      what: 'an alias of an enterprise package',
      file: 'singleuser/client/package.json',
      manifest: { optionalDependencies: { rpc: 'npm:@grpc/grpc-js@^1.8.14' } },
      problem: 'singleuser/client/package.json: optionalDependencies.rpc: npm:@grpc/grpc-js@^1.8.14 is an enterprise package',
    },
    {
      what: 'a file: path into multiuser/',
      file: 'singleuser/client/package.json',
      manifest: { dependencies: { studio: 'file:../../multiuser/studio' } },
      problem: 'singleuser/client/package.json: dependencies.studio: file:../../multiuser/studio is enterprise code',
    },
    {
      what: 'a bare path into multiuser/',
      file: 'common/client/model/package.json',
      manifest: { dependencies: { studio: '../../../multiuser/studio' } },
      problem: 'common/client/model/package.json: dependencies.studio: ../../../multiuser/studio is enterprise code',
    },
    {
      what: 'an enterprise package in the workspace root',
      file: 'package.json',
      manifest: { private: true, devDependencies: { firebase: '^11' } },
      problem: 'package.json: devDependencies.firebase: firebase is an enterprise package',
    },
    {
      what: 'an override that swaps in an enterprise package',
      file: 'package.json',
      manifest: { private: true, overrides: { zod: { '.': '3.24.1', rpc: 'npm:@grpc/proto-loader@0.7' } } },
      problem: 'package.json: overrides.zod.rpc: npm:@grpc/proto-loader@0.7 is an enterprise package',
    },
    {
      what: "Firebase's sign-in in another single-user package",
      file: 'singleuser/client/package.json',
      manifest: { dependencies: { '@firebase/auth': '1.13.6' } },
      problem: 'singleuser/client/package.json: dependencies.@firebase/auth: @firebase/auth is an enterprise package',
    },
    {
      what: 'an enterprise package other than Firebase in the app',
      file: 'singleuser/client/app/package.json',
      manifest: { dependencies: { '@firebase/auth': '1.13.6', 'firebase-admin': '^13' } },
      problem: 'singleuser/client/app/package.json: dependencies.firebase-admin: firebase-admin is an enterprise package',
    },
    {
      what: 'a package of suserver/, closed source, in the single-user edition',
      file: 'singleuser/client/package.json',
      manifest: { dependencies: { '@microquant/account': '*' } },
      problem: 'singleuser/client/package.json: dependencies.@microquant/account: @microquant/account is in suserver/, which is closed source',
    },
    {
      what: 'a file: path into suserver/ in shared code',
      file: 'common/client/model/package.json',
      manifest: { devDependencies: { account: 'file:../../../suserver/account' } },
      problem: 'common/client/model/package.json: devDependencies.account: file:../../../suserver/account is in suserver/, which is closed source',
    },
    {
      what: 'a package of pro/, closed source, in the single-user edition',
      file: 'singleuser/client/package.json',
      manifest: { dependencies: { '@microquant/pro-contracts': '*' } },
      problem: 'singleuser/client/package.json: dependencies.@microquant/pro-contracts: @microquant/pro-contracts is in pro/, which is closed source',
    },
    {
      what: 'a file: path into pro/ in shared code',
      file: 'common/client/model/package.json',
      manifest: { devDependencies: { paid: 'file:../../../pro/contracts' } },
      problem: 'common/client/model/package.json: devDependencies.paid: file:../../../pro/contracts is in pro/, which is closed source',
    },
    {
      what: "Highcharts in the single-user app",
      file: 'singleuser/client/package.json',
      manifest: { dependencies: { highcharts: '^12.1.2' } },
      problem: 'singleuser/client/package.json: dependencies.highcharts: highcharts is Highcharts, which only the Highcharts widgets in multiuser/extensions/highcharts may declare',
    },
    {
      what: "Highcharts' React component in the shared widgets, as a peer dependency",
      file: 'common/client/widgets/package.json',
      manifest: { peerDependencies: { 'highcharts-react-official': '^3.2.1' } },
      problem:
        'common/client/widgets/package.json: peerDependencies.highcharts-react-official: highcharts-react-official is Highcharts, which only the Highcharts widgets in multiuser/extensions/highcharts may declare',
    },
    {
      what: 'an alias of Highcharts',
      file: 'common/client/model/package.json',
      manifest: { dependencies: { charts: 'npm:highcharts@12.1.2' } },
      problem: 'common/client/model/package.json: dependencies.charts: highcharts is Highcharts, which only the Highcharts widgets in multiuser/extensions/highcharts may declare',
    },
    {
      what: "multi-user's package of the Highcharts widgets",
      file: 'singleuser/client/package.json',
      manifest: { dependencies: { '@microquant/widgets-highcharts': '*' } },
      problem:
        'singleuser/client/package.json: dependencies.@microquant/widgets-highcharts: @microquant/widgets-highcharts is Highcharts, which only the Highcharts widgets in multiuser/extensions/highcharts may declare',
    },
  ])('$what', ({ file, manifest, problem }) => {
    expect(check({ [file]: json(manifest) })).toEqual([problem]);
  });
});

test('exits with an error from the command line', async () => {
  const script = fileURLToPath(new URL('../check-manifests.mjs', import.meta.url));
  const clean = await node(script, [], tree(base));
  expect(clean).toEqual({ code: 0, output: 'No enterprise, suserver/, pro/ or Highcharts dependencies in 3 manifests.\n' });
  const failing = await node(script, [], tree({ ...base, 'singleuser/client/package.json': json({ dependencies: { frontend: '*' } }) }));
  expect(failing.code).toBe(1);
  expect(failing.output).toContain('singleuser/client/package.json: dependencies.frontend: frontend is an enterprise package');
});
