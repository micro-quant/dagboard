// Fails when the lockfile installs more than one copy of a package that must be shared by every
// workspace package: React, the UI libraries that keep their state in a React context, such as
// Mantine and Emotion, and Tiptap, whose editor checks that its ProseMirror nodes come from its own
// copy. Two copies give two contexts, so a provider from one copy isn't seen by components from
// the other, and the app fails at runtime ("MantineProvider was not found").
// npm makes a second copy when a workspace pins a version the root's copy doesn't satisfy, as
// when an update moves some of the pins but the lockfile keeps the root's old copy.
// Run it from the repo root: npm run check:single-copies
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Whether a package must have exactly one copy in the lockfile.
 * @param {string} name
 * @returns {boolean}
 */
export function mustBeSingle(name) {
  return (
    name === 'react' ||
    name === 'react-dom' ||
    name.startsWith('@mantine/') ||
    name.startsWith('mantine-') ||
    name === '@emotion/react' ||
    name === '@emotion/cache' ||
    name === '@tanstack/react-query' ||
    name === '@tanstack/react-router' ||
    name.startsWith('@tiptap/')
  );
}

/**
 * Lists each package that must be single and that the lockfile installs more than once, one
 * message each, with every path and version it's installed at.
 * @param {string} root the repo root, which holds package-lock.json
 * @returns {string[]}
 */
export function checkSingleCopies(root) {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  /** @type {Map<string, string[]>} */
  const copies = new Map();
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    // A workspace's own entry, as "common/client/ui-core", isn't an installed copy.
    const match = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(path);
    if (!match || entry.link || !mustBeSingle(match[1])) continue;
    const name = match[1];
    copies.set(name, [...(copies.get(name) ?? []), `${path} (${entry.version})`]);
  }
  return [...copies]
    .filter(([, paths]) => paths.length > 1)
    .map(([name, paths]) => `${name} is installed ${paths.length} times: ${paths.join(', ')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = checkSingleCopies(process.cwd());
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(
      `\n${problems.length} packages that must be shared are installed more than once.` +
        '\nGive every workspace the same version of each, then let npm hoist one copy: delete their entries from' +
        ' package-lock.json and run npm install.',
    );
    process.exit(1);
  }
  console.log('React, Mantine, Emotion, Tiptap and TanStack Query and Router are each installed once.');
}
