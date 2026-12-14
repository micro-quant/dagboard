// What a client's model reads to import code: start_import's instructions give the import's own
// sections, the server's instructions "Using the operations", and read_instructions the rest of
// every chat's sections, so together they hold every section an import follows, each with the
// Markdown it has as the app's operations behave.
import { importCode, instructionSections, sectionIn, sectionMarkdown } from '@microquant/contracts/ai';
import { APP_VARIANTS, clientInstructions, importInstructions } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { serverInstructions } from '../src/endpoint.ts';

describe("an import's instructions over MCP", () => {
  it("lose no section: start_import's, the server's and read_instructions' together hold the import's and every chat's", () => {
    for (const specialist of importCode.specialists) {
      const handedOn = importCode.specialists.filter(({ id }) => specialist.specialists.includes(id));
      const followed = [
        ...importCode.mcp.instructions,
        ...instructionSections,
        specialist.section,
        ...handedOn.map(({ section }) => section),
        ...importCode.instructions,
      ];
      const read = [
        importInstructions(specialist, APP_VARIANTS),
        serverInstructions('https://dagboard.ai/'),
        clientInstructions(['bricks', 'link-bricks', 'dagboards', 'layout', 'apps'], APP_VARIANTS),
      ].join('\n');
      for (const section of followed) {
        expect(read).toContain(sectionMarkdown(sectionIn(section, APP_VARIANTS)));
      }
    }
  });
});
