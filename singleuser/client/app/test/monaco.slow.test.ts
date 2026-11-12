// @vitest-environment jsdom
// The editors' Monaco: the app's own monaco-editor, with Python and CSS as its only
// languages, and Vite's workers from the app's origin.
// In the slow suite: loading monaco-editor's modules takes more than 5 s on CI's runners.
import type { languages as Languages } from 'monaco-editor';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { APP_SHELL_SLOTS } from '../src/shell-slots.ts';

const started: { url: string; options?: WorkerOptions }[] = [];

beforeAll(() => {
  // What Monaco's modules read when they load, which jsdom lacks
  document.queryCommandSupported = () => false;
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal(
    'Worker',
    class {
      constructor(url: string | URL, options?: WorkerOptions) {
        started.push({ url: String(url), options });
      }
    },
  );
});

describe("the editors' Monaco", () => {
  it('has Python and CSS, and none of the languages the editors never set', async () => {
    const monaco = await APP_SHELL_SLOTS.loadMonaco!();

    const languages = monaco.languages.getLanguages().map(({ id }: Languages.ILanguageExtensionPoint) => id);
    expect(languages).toEqual(expect.arrayContaining(['python', 'css']));
    for (const left of ['typescript', 'javascript', 'html', 'json', 'markdown']) expect(languages).not.toContain(left);
  });

  it("starts its CSS worker and its editor worker from the app's own files", async () => {
    await APP_SHELL_SLOTS.loadMonaco!();

    self.MonacoEnvironment!.getWorker!('workerMain.js', 'css');
    self.MonacoEnvironment!.getWorker!('workerMain.js', 'editorWorkerService');

    expect(started).toHaveLength(2);
    const [css, editor] = started.map(({ url }) => new URL(url, location.href));
    expect(css!.origin).toBe(location.origin);
    expect(css!.pathname).toMatch(/css\.worker/);
    expect(editor!.origin).toBe(location.origin);
    expect(editor!.pathname).toMatch(/editor\.worker/);
    expect(started.every(({ options }) => options?.type === 'module')).toBe(true);
  });
});
