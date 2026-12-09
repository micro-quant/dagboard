// The Claude plugin that runs this server (singleuser/claude-plugin) and the repo's marketplace
// that lists it (.claude-plugin/marketplace.json): the plugin runs this package's own version,
// pinned exactly, as Anthropic's directory requires of a package that `npx` runs, and the
// marketplace's entry finds the plugin by its folder and its name.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const PACKAGE = resolve(fileURLToPath(new URL('..', import.meta.url)));
const REPO = resolve(PACKAGE, '..', '..');
const PLUGIN = join(REPO, 'singleuser', 'claude-plugin');
const json = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T;
const { name, version, license } = json<{ name: string; version: string; license: string }>(join(PACKAGE, 'package.json'));

interface Manifest {
  name: string;
  version: string;
  license: string;
  icon: string;
}

// Skipped in copies of this folder that come without the plugin, such as another repository's
describe.skipIf(!existsSync(PLUGIN))('the Claude plugin', () => {
  it("runs this package's own version, pinned exactly", () => {
    const { mcpServers } = json<{ mcpServers: unknown }>(join(PLUGIN, '.mcp.json'));
    expect(mcpServers).toEqual({ 'dagboard-ai': { command: 'npx', args: ['-y', `${name}@${version}`] } });
  });

  it("has the package's version, its licence, an icon and a README", () => {
    const manifest = json<Manifest>(join(PLUGIN, '.claude-plugin', 'plugin.json'));
    expect(manifest.version).toBe(version);
    expect(manifest.license).toBe(license);
    expect(readFileSync(join(PLUGIN, 'LICENSE'), 'utf8')).toBe(readFileSync(join(PACKAGE, 'LICENSE'), 'utf8'));
    expect(existsSync(join(PLUGIN, manifest.icon))).toBe(true);
    const readme = readFileSync(join(PLUGIN, 'README.md'), 'utf8');
    // The directory needs 40 words or more, outside code blocks
    expect(readme.replace(/```[\s\S]*?```/g, '').split(/\s+/).filter(Boolean).length).toBeGreaterThanOrEqual(40);
    expect(readme).toContain(`npx -y ${name}@${version}`);
  });

  it("is listed by the repo's marketplace, by its folder and its name", () => {
    const marketplace = json<{ plugins: unknown[] }>(join(REPO, '.claude-plugin', 'marketplace.json'));
    const manifest = json<Manifest>(join(PLUGIN, '.claude-plugin', 'plugin.json'));
    expect(marketplace.plugins).toEqual([expect.objectContaining({ name: manifest.name, source: './singleuser/claude-plugin' })]);
  });
});
