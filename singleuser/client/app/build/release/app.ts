// The app's folder, the release's default build name, and the commands the release build runs.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The app's folder. */
export const APP = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/** The default build: <version>+<12 hex of the commit>. */
export function defaultBuild(root = APP): string {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  if (git.status !== 0 || !/^[0-9a-f]{40}/.test(git.stdout)) {
    throw new Error(`git can't name the commit, so give --build: ${git.stderr || git.error?.message}`);
  }
  return `${version}+${git.stdout.slice(0, 12)}`;
}

/** Runs `command`, with its output on the build's, and throws when it fails. */
export function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
}
