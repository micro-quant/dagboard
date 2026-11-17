import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The deploy script's dry run, in a scratch git checkout that holds only the script and the static
// server it builds, with a fake release, and gcloud, docker and node on PATH that only log what
// they're asked: the dry run must call none of them but the local browser check's node.
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SCRIPT = 'singleuser/dev/deploy/cloud-run.sh';
const STATIC_SERVER = 'singleuser/client/release/static-server';

const hasTools = ['bash', 'git', 'jq'].every((tool) => spawnSync(tool, ['--version'], { stdio: 'ignore' }).status === 0);

// Obviously fake settings: no real project, bucket or account
const SETTINGS = {
  PROJECT: 'example-project',
  REGION: 'example-region1',
  BUCKET: 'example-bucket',
  REGISTRY: 'example-region1-docker.pkg.dev/example-project/example-repo',
  SERVICE: 'example-app',
  STATIC_ACCOUNT: 'static@example-project.iam.gserviceaccount.com',
  SMOKE_ACCOUNT: 'smoke@example-project.iam.gserviceaccount.com',
};

let scratch = '';
let checkout = '';
let dist = '';
let calls = '';
let imageTag = '';

function git(...args: string[]): string {
  const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: checkout, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

beforeAll(() => {
  if (!hasTools) return;
  scratch = mkdtempSync(join(tmpdir(), 'cloud-run-'));
  checkout = join(scratch, 'checkout');
  dist = join(scratch, 'dist');
  calls = join(scratch, 'calls.log');
  mkdirSync(join(checkout, dirname(SCRIPT)), { recursive: true });
  cpSync(join(ROOT, SCRIPT), join(checkout, SCRIPT));
  cpSync(join(ROOT, STATIC_SERVER), join(checkout, STATIC_SERVER), { recursive: true });
  mkdirSync(join(checkout, 'singleuser/client/app'), { recursive: true });
  writeFileSync(join(checkout, 'singleuser/client/app/.keep'), '');
  git('init', '--quiet');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'A release');
  imageTag = git('rev-parse', `HEAD:${STATIC_SERVER}`).slice(0, 12);
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<!doctype html>\n');
  writeFileSync(join(dist, 'release.json'), `${JSON.stringify({ build: `0.0.0+${git('rev-parse', 'HEAD').slice(0, 12)}` })}\n`);
  const bin = join(scratch, 'bin');
  mkdirSync(bin);
  for (const tool of ['gcloud', 'docker']) {
    writeFileSync(join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> "${calls}"\nexit 1\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  // The browser check starts Playwright's Chromium with node: here it passes without one
  writeFileSync(join(bin, 'node'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'node'), 0o755);
});

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

function dryRun(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync('bash', [join(checkout, SCRIPT), '--dry-run', ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${join(scratch, 'bin')}:${process.env.PATH ?? ''}`,
      HOME: scratch,
      OUT_DIR: join(scratch, 'out'),
      DIST: dist,
      TAG: 'abc1234',
      ...SETTINGS,
      ...env,
    },
  });
  // The commands it would run, with its temporary folders and the paths of the scratch checkout named
  const commands = result.stderr
    .split('\n')
    .filter((line) => line.startsWith('   would run: '))
    .map((line) =>
      line
        .slice('   would run: '.length)
        .replaceAll(checkout, '<checkout>')
        .replaceAll(dist, '<dist>')
        .replace(/\/\S*?\/tmp\.\w+/g, '<work>')
        .replace(/\/tmp\.\w+/g, '<work>'),
    );
  return { ...result, commands };
}

/** Expects a mask of `value` among `lines`, before any other line that names it. */
function expectMaskedFirst(lines: string[], value: string) {
  const mask = lines.indexOf(`::add-mask::${value}`);
  expect(mask, `the mask of ${value}`).toBeGreaterThanOrEqual(0);
  const printed = lines.findIndex((line) => line.includes(value) && !line.startsWith('::add-mask::'));
  if (printed >= 0) expect(mask, `the mask of ${value}, before it's printed`).toBeLessThan(printed);
}

describe.skipIf(!hasTools)('cloud-run.sh --dry-run', () => {
  it('names every setting that the environment lacks, and runs nothing', () => {
    const { status, stderr } = dryRun([], { PROJECT: '', BUCKET: '', SMOKE_ACCOUNT: '' });
    expect(status).toBe(1);
    expect(stderr).toContain('these settings are missing from the environment: PROJECT BUCKET SMOKE_ACCOUNT');
    expect(existsSync(calls)).toBe(false);
  });

  it('deploys with every name from the settings: the image, the upload, a revision with no traffic, the smoke run, then the traffic', () => {
    const { status, commands, stderr } = dryRun([]);
    expect(status, stderr).toBe(0);
    const image = `${SETTINGS.REGISTRY}/static-server:${imageTag}`;
    expect(commands).toEqual([
      'gcloud auth configure-docker example-region1-docker.pkg.dev --quiet',
      `PYODIDE=mounted IMAGE=${SETTINGS.REGISTRY}/static-server <checkout>/${STATIC_SERVER}/build.sh`,
      `docker push --quiet ${image}`,
      'npm run nginx:config --workspace @microquant/app -- --out <work>/nginx',
      "gcloud storage rsync <dist>/assets gs://example-bucket/assets --recursive --no-clobber --exclude=.*\\.br$ --quiet",
      "gcloud storage rsync <dist>/pyodide gs://example-bucket/pyodide --recursive --no-clobber --exclude=.*\\.br$ --quiet",
      'gcloud storage rsync gs://example-bucket/releases/su/t-LIVE/site gs://example-bucket/releases/su/t-abc1234/site --recursive --quiet',
      'gcloud storage rsync <dist> gs://example-bucket/releases/su/t-abc1234/site --recursive --checksums-only --delete-unmatched-destination-objects --exclude=^(assets|pyodide)/|.*\\.br$ --quiet',
      'gcloud storage rsync <work>/nginx gs://example-bucket/releases/su/t-abc1234/nginx --recursive --checksums-only --delete-unmatched-destination-objects --quiet',
      `gcloud run deploy example-app --region=example-region1 --project=example-project --image=${image} --revision-suffix=t-abc1234 --tag=t-abc1234 --update-env-vars=APP=su,RELEASE=t-abc1234 --quiet --no-traffic`,
      `gcloud iam service-accounts sign-jwt (aud https://t-abc1234---example-app.dry-run.invalid/*) --iam-account=${SETTINGS.SMOKE_ACCOUNT}`,
      'npm run smoke:remote --workspace @microquant/app -- --url https://t-abc1234---example-app.dry-run.invalid --header-file <the JWT> --out <work>/smoke.json',
      'gcloud run services update-traffic example-app --to-revisions=example-app-t-abc1234=100 --region=example-region1 --project=example-project --quiet',
      `gcloud artifacts docker tags add ${image} ${SETTINGS.REGISTRY}/static-server:live-su --quiet`,
    ]);
    expect(existsSync(calls)).toBe(false);
  });

  it("passes SMOKE_SKIP's checks on to the smoke run, without the spaces around each name", () => {
    const { status, commands, stderr, stdout } = dryRun([], { SMOKE_SKIP: ' compute , docs' });
    expect(status, stderr).toBe(0);
    expect(stdout).toContain('skipping compute,docs');
    expect(commands).toContain(
      'npm run smoke:remote --workspace @microquant/app -- --url https://t-abc1234---example-app.dry-run.invalid --header-file <the JWT> --out <work>/smoke.json --skip compute,docs',
    );
  });

  it('stops before anything changes when SMOKE_SKIP names no check of the smoke run', () => {
    const { status, commands, stderr } = dryRun([], { SMOKE_SKIP: 'compute,comput' });
    expect(status).toBe(1);
    expect(commands).toEqual([]);
    expect(existsSync(calls)).toBe(false);
    // It names the checks as the smoke run's results do
    const listed = /SMOKE_SKIP: no check "comput": the checks are (.*)$/m.exec(stderr)?.[1];
    const source = readFileSync(join(ROOT, 'singleuser/client/app/browser/smoke-checks.ts'), 'utf8');
    const names = /export const CHECK_NAMES = \[(.*)\] as const;/.exec(source)?.[1];
    expect(names, 'CHECK_NAMES in smoke-checks.ts').toBeDefined();
    expect(listed).toBe([...names!.matchAll(/'([^']+)'/g)].map((match) => match[1]).join(', '));
  });

  it('moves traffic back to a tag, with nothing built or uploaded', () => {
    const { status, commands, stderr } = dryRun(['rollback', 'def5678']);
    expect(status, stderr).toBe(0);
    expect(commands).toEqual([
      'gcloud run services update-traffic example-app --to-revisions=example-app-t-def5678=100 --region=example-region1 --project=example-project --quiet',
      `gcloud artifacts docker tags add ${SETTINGS.REGISTRY}/static-server:TAG ${SETTINGS.REGISTRY}/static-server:live-su --quiet`,
    ]);
  });

  it('records a failed smoke run in the bucket, and in the log SMOKE_LOG names', () => {
    const results = join(scratch, 'out/su/releases/t-abc1234');
    mkdirSync(results, { recursive: true });
    writeFileSync(join(results, 'smoke.json'), '{"ok": false}\n');
    const { status, commands, stdout } = dryRun(['record'], { SMOKE_LOG: 'example-log' });
    expect(status).toBe(0);
    expect(stdout).toContain('Recorded the smoke run at t-abc1234, failed, in gs://example-bucket/env/su/smoke.json');
    expect(commands[0]).toMatch(/^gcloud storage cp <work> gs:\/\/example-bucket\/env\/su\/smoke\.json --content-type=application\/json --quiet$/);
    expect(commands[1]).toMatch(/^gcloud logging write example-log \{.*"tag":"abc1234".*\} --payload-type=json --severity=ERROR --project=example-project --quiet$/);
  });

  it('reads nothing for the tag that serves, and prints none', () => {
    const { status, stdout } = dryRun(['live']);
    expect(status).toBe(0);
    expect(stdout).toBe('');
  });

  it('masks nothing outside GitHub Actions', () => {
    const { status, stdout, stderr } = dryRun([]);
    expect(status, stderr).toBe(0);
    expect(`${stdout}${stderr}`).not.toContain('::add-mask::');
  });

  it("in GitHub Actions, masks every setting but the region, and the accounts' project, before it prints them", () => {
    const { status, stdout, stderr } = dryRun([], { GITHUB_ACTIONS: 'true', SMOKE_LOG: 'example-log' });
    expect(status, stderr).toBe(0);
    const lines = stdout.split('\n');
    const masked = [
      SETTINGS.PROJECT, SETTINGS.BUCKET, SETTINGS.REGISTRY, SETTINGS.SERVICE, 'example-log',
      SETTINGS.STATIC_ACCOUNT, SETTINGS.SMOKE_ACCOUNT,
    ];
    for (const value of masked) {
      expectMaskedFirst(lines, value);
    }
    // The region names no project
    expect(lines).not.toContain(`::add-mask::${SETTINGS.REGION}`);
  });

  it("in GitHub Actions, masks the tag that serves' settings on stderr, keeping stdout for the tag", () => {
    const { status, stdout, stderr } = dryRun(['live'], { GITHUB_ACTIONS: 'true' });
    expect(status).toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toContain(`::add-mask::${SETTINGS.PROJECT}\n`);
  });
});

// The names gcloud reads, outside a dry run, from a fake gcloud that answers as Google Cloud would
// for a service that serves t-live1 and has no revision for the tag a rollback asks for. Its hosts
// are on a reserved domain, in place of Cloud Run's.
describe.skipIf(!hasTools)('cloud-run.sh in GitHub Actions', () => {
  const NUMBER = '123456789012';
  const DEPLOYER = 'deployer@example-other.iam.gserviceaccount.com';
  const HOST = 'example-app-abcdefghij-ex.example.invalid';
  const TAG_HOST = `t-live1---${HOST}`;
  const NEW_HOST = `example-app-${NUMBER}.example-region1.example.invalid`;

  function rollback(env: Record<string, string>) {
    const bin = join(scratch, 'gcloud-bin');
    const service = join(scratch, 'service.json');
    mkdirSync(bin, { recursive: true });
    writeFileSync(service, JSON.stringify({
      metadata: { annotations: { 'run.googleapis.com/urls': JSON.stringify([`https://${NEW_HOST}`, `https://${HOST}`]) } },
      status: {
        url: `https://${HOST}`,
        traffic: [{ percent: 100, revisionName: 'example-app-t-live1', tag: 't-live1', url: `https://${TAG_HOST}` }],
      },
    }));
    writeFileSync(join(bin, 'gcloud'), [
      '#!/bin/sh',
      'case "$*" in',
      `  "config get-value account") echo ${DEPLOYER} ;;`,
      `  "projects describe "*) echo ${NUMBER} ;;`,
      '  "run services list "*) echo example-app ;;',
      `  "run services describe "*) cat "${service}" ;;`,
      `  "run revisions describe example-app-t-live1 "*) echo '{"spec":{"containers":[{"env":[{"name":"RELEASE","value":"t-live1"}]}]}}' ;;`,
      '  *) exit 1 ;;',
      'esac',
      '',
    ].join('\n'));
    chmodSync(join(bin, 'gcloud'), 0o755);
    return spawnSync('bash', [join(checkout, SCRIPT), 'rollback', 'def5678'], {
      encoding: 'utf8',
      env: { PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: scratch, OUT_DIR: join(scratch, 'out'), ASSUME_YES: '1', ...SETTINGS, ...env },
    });
  }

  it("masks the account, the project's number and every URL of the service as soon as it reads them", () => {
    const { status, stdout, stderr } = rollback({ GITHUB_ACTIONS: 'true' });
    expect(status).toBe(1);
    expect(stderr).toContain('no revision example-app-t-def5678: nothing moved');
    const lines = stdout.split('\n');
    for (const value of [DEPLOYER, 'example-other', NUMBER, HOST, TAG_HOST, NEW_HOST]) {
      expectMaskedFirst(lines, value);
    }
    expect(lines.indexOf(`::add-mask::${DEPLOYER}`)).toBeLessThan(lines.indexOf(`   gcloud account: ${DEPLOYER}`));
  });

  it('masks none of them outside GitHub Actions', () => {
    const { status, stdout, stderr } = rollback({});
    expect(status).toBe(1);
    expect(stdout).toContain(`gcloud account: ${DEPLOYER}`);
    expect(`${stdout}${stderr}`).not.toContain('::add-mask::');
  });
});

// build.sh tag names the image the deploy looks up and builds, so when it can't name one, it must
// fail with nothing on stdout, for the deploy to stop there rather than carry on with a half tag
describe.skipIf(!hasTools)("the static server's build.sh tag", () => {
  const tag = (env: Record<string, string> = {}) =>
    spawnSync('bash', [join(checkout, STATIC_SERVER, 'build.sh'), 'tag'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', HOME: scratch, DIST: dist, ...env },
    });

  it("prints the folder's tree, and with Pyodide baked in, its pyodide/<h>/ too", () => {
    expect(tag()).toMatchObject({ status: 0, stdout: `${imageTag}\n` });
    mkdirSync(join(dist, 'pyodide/0123456789abcdef'), { recursive: true });
    try {
      expect(tag({ PYODIDE: 'baked' })).toMatchObject({ status: 0, stdout: `${imageTag}-0123456789abcdef\n` });
    } finally {
      rmSync(join(dist, 'pyodide'), { recursive: true, force: true });
    }
  });

  it('fails with no tag when the release has no pyodide/<h>/ to bake in', () => {
    const result = tag({ PYODIDE: 'baked' });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('must hold one pyodide/<h>/');
  });

  it('fails with no tag when the folder has changes, unless TAG names one', () => {
    const readme = join(checkout, STATIC_SERVER, 'README.md');
    writeFileSync(readme, 'A change\n', { flag: 'a' });
    try {
      const result = tag();
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('has changes');
      expect(tag({ TAG: 'given' })).toMatchObject({ status: 0, stdout: 'given\n' });
      const deploy = dryRun([]);
      expect(deploy.status).toBe(1);
      expect(deploy.stderr).toContain("can't name the image's tag");
      expect(deploy.commands).toEqual([]);
    } finally {
      git('checkout', '--', STATIC_SERVER);
    }
  });
});
