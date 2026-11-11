// What counts as enterprise code for the workspace checks and the app's build checks. The
// single-user edition ships whatever common/ and singleuser/ use, so they must never use any of it.
// The boundary and manifest checks refuse the third-party packages; the app's build checks also
// refuse the modules under enterprisePaths and in their packages, in a repo that has them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Folders, relative to the repo root, that hold enterprise code where a repo has them: the
 * multi-user stack.
 */
export const enterprisePaths = ['multiuser/'];

/**
 * Third-party packages that only the multi-user stack needs: gRPC, cluster and cloud access,
 * and sign-in. A name ending in / covers a whole scope. Subscribers' sign-in in the single-user
 * app is the one exception, in its own files only (firebase-auth.mjs).
 */
export const enterpriseThirdParty = [
  '@grpc/',
  '@kubernetes/client-node',
  '@google-cloud/',
  'firebase',
  '@firebase/',
  'firebase-admin',
];

/**
 * The enterprise package names: those of the packages under enterprisePaths, read from their
 * package.json files, and enterpriseThirdParty.
 * @param {string} root the repo root
 * @returns {string[]}
 */
export function enterprisePackages(root) {
  const names = [...enterpriseThirdParty];
  for (const path of enterprisePaths) collectNames(join(root, path), names);
  return names;
}

/**
 * Whether name is one of names, or in a scope that one of them covers.
 * @param {string} name
 * @param {string[]} names
 */
export function isEnterprisePackage(name, names) {
  return names.some((n) => (n.endsWith('/') ? name.startsWith(n) : name === n));
}

/**
 * @param {string} dir
 * @param {string[]} names
 */
function collectNames(dir, names) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    // Symlinks are skipped: multiuser/brickutils and multiuser/examples point into userlibs/.
    if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
      collectNames(join(dir, entry.name), names);
    } else if (entry.isFile() && entry.name === 'package.json') {
      const { name } = JSON.parse(readFileSync(join(dir, entry.name), 'utf8'));
      if (typeof name === 'string') names.push(name);
    }
  }
}
