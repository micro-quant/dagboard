// The single-copies check (single-copies.mjs) fails when the lockfile installs a shared UI package
// more than once, and passes when each has one copy, whatever other packages are nested.
import { expect, test } from 'vitest';
import { checkSingleCopies } from '../single-copies.mjs';
import { json, tree } from '../test-tree.mjs';

const lock = (packages: Record<string, object>) =>
  checkSingleCopies(tree({ 'package-lock.json': json({ lockfileVersion: 3, packages }) }));

const workspaces = {
  '': { name: 'dagboard' },
  'common/client/ui-core': { name: '@microquant/ui-core', version: '0.0.0' },
  'node_modules/@microquant/ui-core': { resolved: 'common/client/ui-core', link: true },
};

test('passes when each shared package has one copy, and other packages are nested', () => {
  expect(
    lock({
      ...workspaces,
      'node_modules/react': { version: '19.3.1' },
      'node_modules/@mantine/core': { version: '9.8.3' },
      'node_modules/@tiptap/pm': { version: '3.35.1' },
      'node_modules/marked': { version: '18.4.0' },
      'node_modules/monaco-editor/node_modules/marked': { version: '14.0.0' },
      'common/client/ui-core/node_modules/vite': { version: '8.4.0' },
    }),
  ).toEqual([]);
});

test('fails on a workspace copy of Mantine beside the root one', () => {
  expect(
    lock({
      ...workspaces,
      'node_modules/@mantine/core': { version: '9.8.0' },
      'common/client/ui-core/node_modules/@mantine/core': { version: '9.8.3' },
    }),
  ).toEqual([
    '@mantine/core is installed 2 times: node_modules/@mantine/core (9.8.0), common/client/ui-core/node_modules/@mantine/core (9.8.3)',
  ]);
});

test('fails on a copy of React nested under a dependency, and on each package once', () => {
  expect(
    lock({
      ...workspaces,
      'node_modules/react': { version: '19.3.1' },
      'node_modules/some-chart/node_modules/react': { version: '18.3.1' },
      'node_modules/@tiptap/core': { version: '3.34.0' },
      'common/client/ui-core/node_modules/@tiptap/core': { version: '3.35.1' },
      'singleuser/client/app/node_modules/@tiptap/core': { version: '3.35.1' },
    }),
  ).toEqual([
    'react is installed 2 times: node_modules/react (19.3.1), node_modules/some-chart/node_modules/react (18.3.1)',
    '@tiptap/core is installed 3 times: node_modules/@tiptap/core (3.34.0), common/client/ui-core/node_modules/@tiptap/core (3.35.1), singleuser/client/app/node_modules/@tiptap/core (3.35.1)',
  ]);
});
