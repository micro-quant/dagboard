// The frame's entry in an AI client: src/mcp-app/main.tsx, an input of the build beside
// index.html, which the build writes at a fixed name, APP_ENTRY, since a client may keep the UI
// resource's page across releases and the page names only it and its CSS. The CSS of the entry and
// of every chunk it imports goes in APP_STYLES, as @import rules of the files Vite wrote, so their
// url()s stay theirs. Each chunk finds the chunks and assets it loads from its own URL (relative
// URLs, renderBuiltUrl), so they load from the app's files on a page of the client's origin. A
// root without the entry's module, such as a test's fixture app, builds its page alone.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { APP_ENTRY, APP_STYLES } from '@microquant/contracts/mcp-app';
import type { Plugin, Rollup } from 'vite';

type OutputChunk = Rollup.OutputChunk;

/** The entry's name in the build's inputs. */
const MCP_APP_INPUT = 'mcp-app';

/** The entry's module, from the app's folder. */
const MCP_APP_MODULE = 'src/mcp-app/main.tsx';

/** The name the build gives an entry chunk: APP_ENTRY for the frame's, Vite's own for the others. */
const entryFileNames = (chunk: { name: string }): string => (chunk.name === MCP_APP_INPUT ? APP_ENTRY : 'assets/[name]-[hash].js');

/**
 * Builds the frame's entry beside the root's index.html, both resolved against the root, and
 * writes APP_STYLES: the CSS that the entry's chunks import, in the order Vite gives it.
 */
export function mcpApp(): Plugin {
  return {
    name: 'mcp-app',
    apply: 'build',
    // After Vite's own CSS plugin has given each chunk its CSS
    enforce: 'post',
    config({ root }) {
      const from = resolve(root ?? process.cwd());
      const module = join(from, MCP_APP_MODULE);
      if (!existsSync(module)) {
        return undefined;
      }
      return { build: { rolldownOptions: { input: { index: join(from, 'index.html'), [MCP_APP_INPUT]: module }, output: { entryFileNames } } } };
    },
    generateBundle(_options, bundle) {
      const entry = Object.values(bundle).find((file): file is OutputChunk => file.type === 'chunk' && file.isEntry && file.name === MCP_APP_INPUT);
      if (entry === undefined) {
        return;
      }
      const css: string[] = [];
      const seen = new Set<string>();
      const collect = (chunk: OutputChunk) => {
        for (const file of chunk.imports) {
          const imported = bundle[file];
          if (!seen.has(file) && imported?.type === 'chunk') {
            seen.add(file);
            collect(imported);
          }
        }
        for (const file of chunk.viteMetadata?.importedCss ?? []) {
          if (!css.includes(file) && bundle[file]?.type === 'asset') {
            css.push(file);
          }
        }
      };
      collect(entry);
      const from = APP_STYLES.split('/').slice(0, -1).map(() => '..').join('/');
      this.emitFile({
        type: 'asset',
        fileName: APP_STYLES,
        source: css.map((file) => `@import url("${from}/${file}");\n`).join(''),
      });
    },
  };
}
