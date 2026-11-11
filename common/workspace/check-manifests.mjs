// Fails when the workspace root's package.json, or one in common/ or singleuser/, declares a
// third-party enterprise package (enterprise.mjs) or Highcharts, whose widgets are multi-user's, in
// multiuser/extensions/highcharts. The app's may declare Firebase's sign-in packages
// (firebase-auth.mjs). A repo that keeps closed-source folders next to these two runs its own check
// of these manifests beside this one.
// Run it from the repo root: npm run check:manifests
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { enterpriseThirdParty, isEnterprisePackage } from './enterprise.mjs';
import { firebaseAuthManifest, isFirebaseAuth } from './firebase-auth.mjs';
import { isHighcharts } from './highcharts.mjs';

const dependencyFields = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/**
 * The manifests to check: the root's, and every package.json under common/ and singleuser/
 * outside node_modules and singleuser/spikes.
 * @param {string} root the repo root
 * @returns {string[]} absolute paths
 */
export function manifests(root) {
  const files = [join(root, 'package.json')];
  /** @param {string} dir */
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && path !== join(root, 'singleuser', 'spikes')) walk(path);
      } else if (entry.name === 'package.json') {
        files.push(path);
      }
    }
  };
  walk(join(root, 'common'));
  walk(join(root, 'singleuser'));
  return files;
}

/**
 * Lists every enterprise dependency the manifests declare, one message each.
 * @param {string} root the repo root
 * @returns {string[]}
 */
export function checkManifests(root) {
  /** @type {string[]} */
  const problems = [];
  for (const file of manifests(root)) {
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    const where = relative(root, file).split(sep).join('/');
    /**
     * @param {string} key
     * @param {string} name
     * @param {string} spec
     */
    const check = (key, name, spec) => {
      const firebase = where === firebaseAuthManifest ? isFirebaseAuth : () => false;
      const reason = enterpriseDependency(name, spec, firebase) ?? highchartsDependency(name, spec);
      if (reason) problems.push(`${where}: ${key}: ${reason}`);
    };
    for (const field of dependencyFields) {
      for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
        check(`${field}.${name}`, name, String(spec));
      }
    }
    // An override replaces a package wherever it's installed, so its value is checked like a
    // dependency's. Overrides nest: { "a": { ".": "1.0", "b": "npm:c@1" } }.
    /**
     * @param {Record<string, unknown>} overrides
     * @param {string} key
     */
    const checkOverrides = (overrides, key) => {
      for (const [name, value] of Object.entries(overrides)) {
        if (value && typeof value === 'object') {
          checkOverrides(/** @type {Record<string, unknown>} */ (value), `${key}.${name}`);
        } else {
          check(`${key}.${name}`, '', String(value));
        }
      }
    };
    checkOverrides(manifest.overrides ?? {}, 'overrides');
  }
  return problems;
}

/**
 * Why a dependency is an enterprise one, or undefined if it isn't.
 * @param {string} name the dependency's name, or '' for an override
 * @param {string} spec its version, alias, path or URL
 * @param {(name: string) => boolean} allowed the enterprise packages this manifest may declare
 * @returns {string | undefined}
 */
function enterpriseDependency(name, spec, allowed) {
  const enterprise = (/** @type {string} */ n) => isEnterprisePackage(n, enterpriseThirdParty) && !allowed(n);
  if (name && enterprise(name)) return `${name} is an enterprise package`;
  const alias = /^npm:((?:@[^/@]+\/)?[^/@]+)/.exec(spec);
  if (alias && enterprise(alias[1])) return `${spec} is an enterprise package`;
  return undefined;
}

/**
 * Why a dependency is Highcharts, which only multi-user's Highcharts widgets may declare, or
 * undefined if it isn't.
 * @param {string} name the dependency's name, or '' for an override
 * @param {string} spec its version, alias, path or URL
 * @returns {string | undefined}
 */
function highchartsDependency(name, spec) {
  const alias = /^npm:((?:@[^/@]+\/)?[^/@]+)/.exec(spec);
  const highcharts = [name, alias?.[1]].find((n) => n && isHighcharts(n));
  return highcharts
    ? `${highcharts} is Highcharts, which only the Highcharts widgets in multiuser/extensions/highcharts may declare`
    : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd();
  const problems = checkManifests(root);
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`\n${problems.length} enterprise or Highcharts dependencies in common/, singleuser/ or the workspace root.`);
    process.exit(1);
  }
  console.log(`No enterprise or Highcharts dependencies in ${manifests(root).length} manifests.`);
}
