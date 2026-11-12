// Builds the release that every browser test runs on, once for all three projects: build/release.ts
// with the Pyodide host's assets, and the webR host's, which it builds where they're missing, at Brotli quality 1 for speed, into a temporary folder, with the
// page that widget-frame.e2e.ts frames outside widgets on (FRAMES_PAGE), for the fake site that
// handoff.e2e.ts serves (siteUrl()), and with the fake cloud drives that the fakeDrives
// fixture serves (APP_DRIVES=fake), and with the fake account that the fakeAccount fixture
// serves (APP_ACCOUNT=fake), which a browser offers only once its test asks it to. E2E_RELEASE names it for the tests, and a release built
// already when it's set, for E2E_SITE_PORT's site and the fake drives. The release verifies widget
// packages' provenance against a fake Sigstore's trusted root, which E2E_SIGSTORE names with
// its keys, in a folder of its own, so the release never serves them. The host's previous release,
// which the build takes the earlier environment releases from, holds a fake one, the app's assets
// under EARLIER_RELEASE's name. The default sources' repos, which the tests' fake GitHub serves
// (browser/default-repos.ts), are read here first, so their libraries are described once.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeSigstore } from '@microquant/contracts/provenance-testing';
import { ENVIRONMENT_FILE } from '@microquant/pyodide-host/environment';
import { ENVIRONMENT_FILE as R_ENVIRONMENT_FILE } from '@microquant/webr-host/environment';
import { ENVIRONMENT_RELEASE } from '@microquant/pyodide-host/plan';
import { MANIFEST } from '@microquant/webr-host/plan';
import { readDefaultRepos } from '../browser/default-repos.ts';
import { PYODIDE_ASSETS } from '../vite/pyodide-assets.ts';
import { WEBR_ASSETS } from '../vite/webr-assets.ts';
import { APP, EARLIER_FOLDER, EARLIER_RELEASE, FRAMES_PAGE, RELEASE, SIGSTORE, siteUrl } from './fixtures.ts';

export default async function globalSetup(): Promise<(() => void) | undefined> {
  if (process.env[RELEASE]) {
    return undefined;
  }
  if (!existsSync(join(PYODIDE_ASSETS, 'pyodide-lock.json'))) {
    throw new Error(`No Pyodide assets in ${PYODIDE_ASSETS}: run npm run build:assets --workspace @microquant/pyodide-host first`);
  }
  // From webR's release on GitHub, which ci-slow.yml doesn't build first, and again where they
  // predate the managed R environment, or are another environment release's than the Pyodide host's
  const webrRelease = () => (JSON.parse(readFileSync(join(WEBR_ASSETS, MANIFEST), 'utf8')) as { release?: string }).release;
  if ([MANIFEST, R_ENVIRONMENT_FILE].some((file) => !existsSync(join(WEBR_ASSETS, file))) || webrRelease() !== ENVIRONMENT_RELEASE) {
    const webr = spawnSync('npm', ['run', 'build:assets', '--workspace', '@microquant/webr-host'], { cwd: APP, stdio: 'inherit' });
    if (webr.status !== 0) {
      throw new Error(`The webR host's build:assets failed with ${webr.status ?? webr.signal}`);
    }
  }
  // The default sources' repos, which every test's fake GitHub serves, with their libraries
  // described once here rather than in each test's process
  readDefaultRepos();
  const out = mkdtempSync(join(tmpdir(), 'app-e2e-'));
  const sigstore = mkdtempSync(join(tmpdir(), 'app-e2e-sigstore-'));
  const remove = () => [out, sigstore].forEach((folder) => rmSync(folder, { recursive: true, force: true }));
  const previous = mkdtempSync(join(tmpdir(), 'app-e2e-previous-'));
  const earlier = join(previous, EARLIER_FOLDER);
  cpSync(PYODIDE_ASSETS, earlier, { recursive: true });
  const environment = JSON.parse(readFileSync(join(earlier, ENVIRONMENT_FILE), 'utf8')) as Record<string, unknown>;
  writeFileSync(join(earlier, ENVIRONMENT_FILE), JSON.stringify({ ...environment, release: EARLIER_RELEASE }));
  const saved = await (await fakeSigstore()).save();
  writeFileSync(join(sigstore, 'sigstore.json'), JSON.stringify(saved));
  writeFileSync(join(sigstore, 'trusted-root.json'), JSON.stringify(saved.trustedRoot));
  const built = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'build/release.ts', '--assets', PYODIDE_ASSETS, '--webr', WEBR_ASSETS, '--out', out, '--quality', '1',
      '--page', join(APP, FRAMES_PAGE), '--trusted-root', join(sigstore, 'trusted-root.json'), '--previous', previous,
    ],
    { cwd: APP, stdio: 'inherit', env: { ...process.env, APP_SITE_URL: siteUrl(), APP_DRIVES: 'fake', APP_ACCOUNT: 'fake' } },
  );
  // The release holds its own copy
  rmSync(previous, { recursive: true, force: true });
  if (built.status !== 0) {
    remove();
    throw new Error(`build/release.ts failed with ${built.status ?? built.signal}`);
  }
  process.env[RELEASE] = out;
  process.env[SIGSTORE] = join(sigstore, 'sigstore.json');
  return remove;
}
