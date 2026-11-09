// @vitest-environment jsdom
// The harness's page: Reload reads the package's files again, so a package rebuilt with another
// widget.json gets the controls of its slots and settings, and keeps the values given to those it
// had before.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WidgetManifest } from '@microquant/contracts/widgets';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const SDK = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = readFileSync(join(SDK, 'harness', 'index.html'), 'utf8');
const EXAMPLE: WidgetManifest = JSON.parse(readFileSync(join(SDK, 'examples', 'text-input', 'widget.json'), 'utf8'));

// The package the page reads, which a case changes as a rebuild would
let files: Record<string, string> = {};

const controls = () => document.getElementById('controls') as HTMLFormElement;
const control = (name: string) => controls().elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
const names = () => [...controls().elements].map((element) => (element as HTMLInputElement).name);
const title = () => document.getElementById('title')!.textContent;

async function reload(manifest: WidgetManifest) {
  const framed = () => document.getElementById('log')!.textContent!.match(/ framed /g)?.length ?? 0;
  const before = framed();
  files = { ...files, 'widget.json': JSON.stringify(manifest) };
  document.getElementById('reload')!.click();
  await vi.waitFor(() => expect(framed()).toBe(before + 1));
}

describe("the harness's page", () => {
  beforeAll(async () => {
    document.documentElement.innerHTML = PAGE.replace(/<script[\s\S]*?<\/script>/g, '');
    files = { 'widget.json': JSON.stringify(EXAMPLE), 'widget.js': '', 'widget.css': '' };
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('fetch', async (url: string) => {
      const text = files[url.replace(/^\/package\//, '')];
      return new Response(text ?? 'not found', { status: text === undefined ? 404 : 200 });
    });
    await import('../harness/main.ts');
    await vi.waitFor(() => expect(title()).toContain(EXAMPLE.name));
  });
  afterAll(() => vi.unstubAllGlobals());

  it("draws the controls of a rebuilt package's slots and settings, keeping the values given to those it had", async () => {
    expect(names()).toContain('output:');
    control('output:')!.value = JSON.stringify({ scalar: { string: 'typed' } });
    control('label')!.value = 'Symbol';

    // The same name and version, with an input and a setting more
    const widget = {
      ...EXAMPLE.widget,
      inputs: [{ name: 'choices', type: 'str', container: 'array' }],
      settings: [...EXAMPLE.widget.settings, { name: 'placeholder', type: 'str', container: 'scalar', defaultValue: 'Type here' }],
    };
    await reload({ ...EXAMPLE, widget });
    expect(names()).toContain('input:choices');
    expect(JSON.parse(control('settings')!.value)).toEqual({ CSS: null, placeholder: 'Type here' });
    expect(control('output:')!.value).toBe(JSON.stringify({ scalar: { string: 'typed' } }));
    expect(control('label')!.value).toBe('Symbol');

    // A visualization, whose box has a height
    await reload({ ...EXAMPLE, widget: { ...widget, kind: 'visualization', layout: { col: 0, row: 0, w: 6, h: 4 } } });
    expect(names()).toContain('height');
  });
});
