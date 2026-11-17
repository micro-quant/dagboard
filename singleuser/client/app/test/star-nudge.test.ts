// The note that asks once for a star or a visit to the Discord: its links from the config, its one
// showing in a browser, which localStorage keeps, after the first rerun after an edit only, and
// never in a frame, without a link, or where the browser stores nothing.
import { describe, expect, it, vi } from 'vitest';
import { trackShellEvent } from '../src/analytics.ts';
import { nudgeLinks, STAR_NUDGE_KEY, startStarNudge, takeShowing } from '../src/star-nudge.tsx';

const CONFIG = { githubUrl: 'https://github.com/example/repo', discordUrl: 'https://discord.gg/example' };

/** A localStorage of its own. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const items = new Map<string, string>();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
}

const rerunAfterEdit = () => trackShellEvent('Dagboard rerun after edit', {});

describe('the star note', () => {
  it("links the repo, then the Discord, for those the config has", () => {
    expect(nudgeLinks(CONFIG)).toEqual([
      { title: 'Star us on GitHub', href: CONFIG.githubUrl },
      { title: 'Join the Discord', href: CONFIG.discordUrl },
    ]);
    expect(nudgeLinks({ discordUrl: CONFIG.discordUrl })).toEqual([{ title: 'Join the Discord', href: CONFIG.discordUrl }]);
    expect(nudgeLinks({})).toEqual([]);
  });

  it('shows once in a browser, which keeps that it showed, and not where storage fails', () => {
    const storage = memoryStorage();
    expect(takeShowing(storage)).toBe(true);
    expect(storage.getItem(STAR_NUDGE_KEY)).not.toBeNull();
    expect(takeShowing(storage)).toBe(false);
    const failing = {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => undefined,
    };
    expect(takeShowing(failing)).toBe(false);
    expect(takeShowing({ getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } })).toBe(false);
    expect(takeShowing(undefined)).toBe(false);
  });

  it("shows after the first rerun after an edit only, once, and never again in the browser, closed or not", () => {
    const storage = memoryStorage();
    const show = vi.fn();
    const stop = startStarNudge({ config: CONFIG, storage, show, framed: false });
    trackShellEvent('Prompt sent', {});
    trackShellEvent('Dagboard shared', { method: 'link' });
    expect(show).not.toHaveBeenCalled();

    rerunAfterEdit();
    rerunAfterEdit();
    expect(show).toHaveBeenCalledExactlyOnceWith(nudgeLinks(CONFIG));
    stop();

    // A later page, in the same browser
    const later = vi.fn();
    const stopLater = startStarNudge({ config: CONFIG, storage, show: later, framed: false });
    rerunAfterEdit();
    expect(later).not.toHaveBeenCalled();
    stopLater();
  });

  it("never shows in a frame, such as the AI client's, or with no link to give", () => {
    const show = vi.fn();
    const storage = memoryStorage();
    const stops = [startStarNudge({ config: CONFIG, storage, show, framed: true }), startStarNudge({ config: {}, storage, show, framed: false })];
    rerunAfterEdit();
    expect(show).not.toHaveBeenCalled();
    expect(storage.getItem(STAR_NUDGE_KEY)).toBeNull();
    stops.forEach((stop) => stop());
  });

  it('shows nothing until stopped, and nothing after', () => {
    const show = vi.fn();
    const stop = startStarNudge({ config: CONFIG, storage: memoryStorage(), show, framed: false });
    stop();
    rerunAfterEdit();
    expect(show).not.toHaveBeenCalled();
  });
});
