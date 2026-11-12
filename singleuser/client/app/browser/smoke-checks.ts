// The smoke run's checks by name, the ones SMOKE_SKIP leaves out, and how it tells that the default
// libraries' repos can't be read (browser/remote-smoke.ts). Kept apart from the run, which starts a
// browser, so that its tests run in npm test.

/** The smoke run's checks, by the names its results give them. */
export const CHECK_NAMES = ['page', 'isolation', 'compute', 'gallery', 'docs', 'gallery redirect'] as const;

export type CheckName = (typeof CHECK_NAMES)[number];

export interface Check {
  name: string;
  ok: boolean;
  seen: string;
  /** A check that didn't run, and so neither passed nor failed. */
  skipped?: true;
}

/**
 * The checks that `value`, SMOKE_SKIP's comma-separated names, skips. It throws on a name that's
 * not a check's, before the run starts, so that a misspelled name can't leave a check running
 * that was meant to be skipped, or the other way round.
 */
export function parseSkip(value: string | undefined): Set<CheckName> {
  const names = (value ?? '').split(',').map((name) => name.trim()).filter((name) => name !== '');
  const unknown = names.filter((name) => !(CHECK_NAMES as readonly string[]).includes(name));
  if (unknown.length > 0) {
    throw new Error(`SMOKE_SKIP names no check ${unknown.map((name) => `"${name}"`).join(', ')}: the checks are ${CHECK_NAMES.join(', ')}`);
  }
  return new Set(names as CheckName[]);
}

/** A check that SMOKE_SKIP leaves out. */
export const skippedBySetting = (name: CheckName): Check => ({ name, ok: true, skipped: true, seen: 'skipped: SMOKE_SKIP' });

/** The repos of the app's default sources, as default-sources.json names them, such as `github.com/<owner>/<name>`. */
export function defaultRepos(json: string): string[] {
  const { sources } = JSON.parse(json) as { sources?: { repo?: unknown }[] };
  return (sources ?? []).flatMap(({ repo }) => (typeof repo === 'string' ? [repo] : []));
}

/** What the app logs when a default source's repo answers as if it weren't there, and no token was sent (the monoserver's default sources). */
const NO_ACCESS = "isn't public, or isn't there";

/**
 * Watches the page for signs that the default libraries' repos can't be read without a token: the
 * app's message that one "isn't public, or isn't there", or GitHub's API answering 404 for the
 * commit of one's pinned ref, the first thing the app reads of it.
 * A private repo looks so to a browser with no token, such as the smoke run's, and then the
 * libraries' bricks never load, so Python can't compute a sample. Only the default sources' repos
 * count: any other 404 or error leaves it unseen.
 */
export class LibrariesUnreadable {
  /** The repos it has seen unreadable, as default-sources.json names them. */
  readonly repos = new Set<string>();
  private readonly apis: { repo: string; prefix: string }[];
  private noticed?: () => void;
  readonly whenSeen: Promise<void>;
  private readonly defaults: readonly string[];

  constructor(defaults: readonly string[]) {
    this.defaults = defaults;
    this.apis = defaults.flatMap((repo) => {
      const [host, owner, name] = repo.toLowerCase().split('/');
      return host === 'github.com' && owner && name ? [{ repo, prefix: `https://api.github.com/repos/${owner}/${name}` }] : [];
    });
    this.whenSeen = new Promise((resolve) => {
      this.noticed = resolve;
    });
  }

  get seen(): boolean {
    return this.repos.size > 0;
  }

  /** A line the page or one of its workers logged. */
  console(text: string) {
    if (!text.includes(NO_ACCESS)) return;
    for (const repo of this.defaults) {
      if (text.includes(`${repo} ${NO_ACCESS}`)) this.see(repo);
    }
  }

  /** A response the page got. */
  response(status: number, url: string) {
    if (status !== 404) return;
    const target = url.toLowerCase();
    for (const { repo, prefix } of this.apis) {
      if (target.startsWith(`${prefix}/commits/`)) this.see(repo);
    }
  }

  private see(repo: string) {
    this.repos.add(repo);
    this.noticed?.();
  }

  /**
   * `wait`'s value, or, once the repos are seen unreadable, an error after `graceMs` more if it
   * still hasn't settled: the app can't get past where it waits then, so the run needn't wait out
   * its whole timeout.
   */
  async race<T>(wait: Promise<T>, graceMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const given = this.whenSeen.then(() => new Promise<'given up'>((resolve) => {
      timer = setTimeout(() => resolve('given up'), graceMs);
    }));
    try {
      const result = await Promise.race([wait.then((value) => ({ value })), given]);
      if (result === 'given up') {
        throw new Error(`gave up ${Math.round(graceMs / 1000)} s after the default libraries' repos turned out unreadable`);
      }
      return result.value;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The compute check's result when it failed with `error`: skipped, when the repos were seen
   * unreadable, since the bricks it runs come from them; otherwise the failure.
   */
  computeFailed(error: string): Check {
    if (!this.seen) {
      return { name: 'compute', ok: false, seen: error };
    }
    return {
      name: 'compute',
      ok: true,
      skipped: true,
      seen: `skipped: the default libraries' repos aren't readable without a token (${[...this.repos].join(', ')}), so Python can't compute the sample: ${error}`,
    };
  }
}
