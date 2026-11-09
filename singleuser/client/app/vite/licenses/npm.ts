// The npm packages' part: the package that holds a bundled module, and a package's section, with
// its declared licence, its source and the texts of its licence files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BY_NAME, entryFor, refusal } from '../allowed-licenses.ts';
import { LICENSE_FILE, text, type Section } from './text.ts';

/** The folder of the npm package that holds module `id`, or undefined for the app's own code. */
export function packageFolder(id: string): string | undefined {
  const file = id.replace(/^\0/, '').split('?')[0]!;
  const at = file.lastIndexOf('/node_modules/');
  if (at < 0) return undefined;
  const [scope, name] = file.slice(at + '/node_modules/'.length).split('/');
  return `${file.slice(0, at)}/node_modules/${scope!.startsWith('@') ? `${scope}/${name}` : scope}`;
}

/** The licence a package.json declares, as SPDX, or undefined. */
function declaredLicense(json: { license?: unknown; licenses?: unknown }): string | undefined {
  const name = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : typeof value === 'object' && value !== null && 'type' in value ? String(value.type) : undefined;
  if (json.license !== undefined) return name(json.license);
  if (Array.isArray(json.licenses)) return json.licenses.map(name).filter(Boolean).join(' OR ') || undefined;
  return undefined;
}

/** Where a package.json says the package's source is, as a URL, or undefined. */
export function sourceUrl(json: { repository?: unknown; homepage?: unknown }): string | undefined {
  const repository = typeof json.repository === 'object' && json.repository !== null && 'url' in json.repository ? json.repository.url : json.repository;
  if (typeof repository === 'string') {
    // npm's shorthands, github:owner/repo and owner/repo, and git's URLs
    const shorthand = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(repository);
    if (shorthand) return `https://github.com/${shorthand[1]}`;
    return repository
      .replace(/^git\+/, '')
      .replace(/^(?:git|ssh):\/\/(?:git@)?/, 'https://')
      .replace(/^git@([^:]+):/, 'https://$1/')
      .replace(/\.git$/, '');
  }
  return typeof json.homepage === 'string' ? json.homepage : undefined;
}

/** A package's section: its name and version, its licence, and its licence files' texts; and why the check refuses it, if it does. */
export function packageSection(folder: string): { key: string; section: Section; refused?: string } {
  const json = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license?: unknown;
    licenses?: unknown;
    repository?: unknown;
    homepage?: unknown;
  };
  const files = readdirSync(folder)
    .filter((file) => LICENSE_FILE.test(file) && statSync(join(folder, file)).isFile())
    .sort();
  const texts = files.map((file) => (files.length > 1 ? `${file}:\n\n` : '') + text(readFileSync(join(folder, file), 'utf8')));
  const key = `${json.name} ${json.version}`;
  return {
    key,
    refused: entryFor(BY_NAME, json.name, json.version) === undefined ? refusal(declaredLicense(json)) : undefined,
    section: {
      header: [key, `License: ${declaredLicense(json) ?? 'none declared'}`, ...(sourceUrl(json) === undefined ? [] : [`Source: ${sourceUrl(json)}`])],
      text: texts.join('\n\n') || 'The package has no licence file.',
      shared: texts.length > 0,
    },
  };
}
