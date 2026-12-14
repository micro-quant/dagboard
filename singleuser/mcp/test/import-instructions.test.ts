// What a client's model reads to import code: start_import's instructions give the import's own
// sections, with the build guide, and the endpoint's read_instructions every chat's section,
// "Using the operations" among them, so together they hold every section an import follows, each
// with the Markdown it has as the app's operations behave. A project's instructions may leave out
// the specialists for kinds of file it doesn't hold, but never the project's own or the import's.
import { importCode, instructionSections, sectionIn, sectionMarkdown } from '@microquant/contracts/ai';
import { APP_VARIANTS, ENDPOINT_SECTIONS, endpointInstructions, importInstructions } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';

describe("an import's instructions over MCP", () => {
  it("lose no section: start_import's and read_instructions' together hold the import's and every chat's", () => {
    expect(ENDPOINT_SECTIONS).toEqual(expect.arrayContaining(instructionSections.map(({ id }) => id)));
    for (const specialist of importCode.specialists) {
      const handedOn = importCode.specialists.filter(({ id }) => specialist.specialists.includes(id));
      const followed = [
        ...importCode.mcp.instructions,
        ...instructionSections,
        specialist.section,
        ...handedOn.map(({ section }) => section),
        ...importCode.instructions,
      ];
      const read = [importInstructions(specialist, APP_VARIANTS), endpointInstructions(null, APP_VARIANTS)].join('\n');
      for (const section of followed) {
        expect(read).toContain(sectionMarkdown(sectionIn(section, APP_VARIANTS)));
      }
    }
  });

  it("keep a project's own section and the import's, whichever specialists its files go to", () => {
    const project = importCode.specialists.find(({ id }) => id === 'project')!;
    for (const handedOn of [[], ['notebook'], ['python', 'spreadsheet']]) {
      const instructions = importInstructions(project, APP_VARIANTS, handedOn);
      for (const section of [...importCode.mcp.instructions, project.section, ...importCode.instructions]) {
        expect(instructions).toContain(sectionMarkdown(sectionIn(section, APP_VARIANTS)));
      }
      for (const other of importCode.specialists.filter(({ id }) => id !== 'project')) {
        expect(instructions.includes(sectionMarkdown(sectionIn(other.section, APP_VARIANTS)))).toBe(handedOn.includes(other.id));
      }
    }
  });
});
