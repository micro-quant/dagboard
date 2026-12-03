// Claude Desktop's extension of the server, dist/dagboard-ai.mcpb: an MCP Bundle, the zip
// of a manifest, the server's bundle and the package's LICENSE and NOTICE, which Claude Desktop
// runs with its own Node over stdio, so the user needs neither Node nor npm.
// `npm run build:mcpb --workspace @micro-quant/mcp` builds the bundle, then this packs it with
// Anthropic's mcpb, which checks the manifest first.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packExtension } from '@anthropic-ai/mcpb';
import { ENDPOINT_OPERATIONS } from '@microquant/contracts/mcp-app';

const PACKAGE = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** The licence's files, which the npm package and the extension both carry, as the Apache License asks of each copy. */
export const LEGAL_FILES = ['LICENSE', 'NOTICE'];

/** The bundle's manifest, for the package's `version`. */
export function mcpbManifest(version: string): Record<string, unknown> {
  return {
    manifest_version: '0.3',
    name: 'dagboard-ai',
    display_name: 'dagboard.ai',
    version,
    description: "Build and run microQuant's Python bricks and dagboards in the dagboard.ai app, which Claude shows in the conversation.",
    long_description:
      "dagboard.ai's tools run in the dagboard.ai app, which Claude shows in a frame of the conversation, on a workspace kept in that frame's own storage. " +
      'The server itself keeps no data, needs no account or key, and calls no server: the frame loads the app from https://dagboard.ai/. ' +
      'With your own dagboard.ai tab open and paired, the tools run there instead, on your workspace, through a relay on 127.0.0.1 that only that tab may use: the one file the server writes on your machine keeps the hash of the pairing token. ' +
      'A write, such as saving a dagboard, runs only once you confirm it in the app.',
    author: { name: 'microQuant', url: 'https://dagboard.ai/' },
    homepage: 'https://dagboard.ai/',
    license: 'Apache-2.0',
    server: {
      type: 'node',
      entry_point: 'server/server.mjs',
      mcp_config: { command: 'node', args: ['${__dirname}/server/server.mjs'] },
    },
    tools: ENDPOINT_OPERATIONS.map(({ name, title }) => ({ name, description: title })),
    prompts_generated: true,
    keywords: ['dagboard', 'microquant', 'python', 'dashboard'],
    compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: '>=20.0.0' } },
  };
}

/** Packs `bundle`, the server's dist/server.mjs, as the extension at `out`, from a folder of its own under `work`. */
export async function packMcpb({ bundle, out, work }: { bundle: string; out: string; work: string }): Promise<void> {
  const { version } = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as { version: string };
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(work, 'server'), { recursive: true });
  writeFileSync(join(work, 'manifest.json'), `${JSON.stringify(mcpbManifest(version), null, 2)}\n`);
  copyFileSync(bundle, join(work, 'server', 'server.mjs'));
  for (const file of LEGAL_FILES) {
    copyFileSync(join(PACKAGE, file), join(work, file));
  }
  if (!(await packExtension({ extensionPath: work, outputPath: out, silent: true }))) {
    throw new Error(`mcpb couldn't pack ${work}`);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = join(PACKAGE, 'dist');
  const out = join(dist, 'dagboard-ai.mcpb');
  await packMcpb({ bundle: join(dist, 'server.mjs'), out, work: join(dist, 'mcpb') });
  console.error(`Claude Desktop's extension: ${out}`);
}
