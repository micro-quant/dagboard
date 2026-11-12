// The smoke run's checks that SMOKE_SKIP leaves out, and how it tells that the default libraries'
// repos can't be read, which turns a failed compute check into a skipped one (browser/remote-smoke.ts).
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECK_NAMES, defaultRepos, LibrariesUnreadable, parseSkip, skippedBySetting } from '../browser/smoke-checks.ts';

const REPOS = ['github.com/example/bricks', 'github.com/example/samples'];
const NO_ACCESS = (repo: string) =>
  `The app has no Logic Bricks of bricks: ${repo} isn't public, or isn't there: if it's private, give your github.com token to read it`;

describe("SMOKE_SKIP's checks", () => {
  it('skips the checks it names, each reported as passed and skipped', () => {
    expect([...parseSkip(' compute, docs ,')]).toEqual(['compute', 'docs']);
    expect([...parseSkip('gallery redirect')]).toEqual(['gallery redirect']);
    expect(skippedBySetting('compute')).toEqual({ name: 'compute', ok: true, skipped: true, seen: 'skipped: SMOKE_SKIP' });
  });

  it('skips none when it is unset or empty', () => {
    expect(parseSkip(undefined).size).toBe(0);
    expect(parseSkip('').size).toBe(0);
  });

  it('fails on a name that is no check, naming the checks', () => {
    expect(() => parseSkip('compute,comput')).toThrow(`SMOKE_SKIP names no check "comput": the checks are ${CHECK_NAMES.join(', ')}`);
  });
});

describe("the default libraries' repos", () => {
  it("are the repos of the app's default sources", () => {
    const repos = defaultRepos(readFileSync(new URL('../default-sources.json', import.meta.url), 'utf8'));
    expect(repos.length).toBeGreaterThan(0);
    expect(repos.every((repo) => repo.startsWith('github.com/'))).toBe(true);
  });
});

describe('LibrariesUnreadable', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sees the app's message that a default source's repo isn't public, from the page or a worker", () => {
    const libraries = new LibrariesUnreadable(REPOS);
    libraries.console('Some other error');
    expect(libraries.seen).toBe(false);
    libraries.console(NO_ACCESS(REPOS[1]!));
    expect([...libraries.repos]).toEqual([REPOS[1]]);
  });

  it("sees GitHub's 404 for a default source's pinned commit, and no other answer", () => {
    const libraries = new LibrariesUnreadable(REPOS);
    libraries.response(200, 'https://api.github.com/repos/example/bricks/commits/v1.0.0');
    libraries.response(403, 'https://api.github.com/repos/example/bricks/commits/v1.0.0');
    libraries.response(404, 'https://api.github.com/repos/example/bricks/contents/missing.py');
    libraries.response(404, 'https://api.github.com/repos/example/other/commits/v1.0.0');
    libraries.response(404, 'https://api.github.com/repos/example/bricks-more/commits/v1.0.0');
    libraries.response(404, 'https://example.com/repos/example/bricks/commits/v1.0.0');
    expect(libraries.seen).toBe(false);
    libraries.response(404, 'https://api.github.com/repos/Example/Bricks/commits/v1.0.0');
    expect([...libraries.repos]).toEqual([REPOS[0]]);
  });

  it("ignores another repo's message", () => {
    const libraries = new LibrariesUnreadable(REPOS);
    libraries.console(NO_ACCESS('github.com/someone/else'));
    expect(libraries.seen).toBe(false);
  });

  it('fails compute as before when it saw nothing', () => {
    const libraries = new LibrariesUnreadable(REPOS);
    expect(libraries.computeFailed("Python's charts for ABC: Timeout 300000ms exceeded.")).toEqual({
      name: 'compute', ok: false, seen: "Python's charts for ABC: Timeout 300000ms exceeded.",
    });
  });

  it('skips compute when it failed once the repos turned out unreadable, naming them', () => {
    const libraries = new LibrariesUnreadable(REPOS);
    libraries.console(NO_ACCESS(REPOS[0]!));
    libraries.response(404, 'https://api.github.com/repos/example/samples/commits/v1.0.0');
    const check = libraries.computeFailed("Python's charts for ABC: Timeout 300000ms exceeded.");
    expect(check).toMatchObject({ name: 'compute', ok: true, skipped: true });
    expect(check.seen).toBe(
      "skipped: the default libraries' repos aren't readable without a token (github.com/example/bricks, github.com/example/samples), " +
        "so Python can't compute the sample: Python's charts for ABC: Timeout 300000ms exceeded.",
    );
  });

  it("waits as long as the step's own timeout while it has seen nothing", async () => {
    vi.useFakeTimers();
    const libraries = new LibrariesUnreadable(REPOS);
    const step = libraries.race(new Promise<string>((resolve) => setTimeout(() => resolve('shown'), 120_000)), 60_000);
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(step).resolves.toBe('shown');
  });

  it('gives a step only the grace once the repos turn out unreadable', async () => {
    vi.useFakeTimers();
    const libraries = new LibrariesUnreadable(REPOS);
    const step = libraries.race(new Promise<string>(() => {}), 60_000);
    const settled = expect(step).rejects.toThrow("gave up 60 s after the default libraries' repos turned out unreadable");
    await vi.advanceTimersByTimeAsync(10_000);
    libraries.console(NO_ACCESS(REPOS[0]!));
    await vi.advanceTimersByTimeAsync(60_000);
    await settled;
  });

  it('still lets a step that ends within the grace pass', async () => {
    vi.useFakeTimers();
    const libraries = new LibrariesUnreadable(REPOS);
    libraries.console(NO_ACCESS(REPOS[0]!));
    const step = libraries.race(new Promise<string>((resolve) => setTimeout(() => resolve('shown'), 5_000)), 60_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(step).resolves.toBe('shown');
  });
});
