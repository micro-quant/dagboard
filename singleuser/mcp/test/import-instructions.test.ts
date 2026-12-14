// What a client's model reads to import code: start_import's instructions give the import's own
// sections, with the build guide, and the endpoint's read_instructions every chat's section,
// "Using the operations" among them, so together they hold every section an import follows, each
// with the Markdown it has as the app's operations behave, but for the parts the client's model
// skips, since it coordinates the import and does each specialist's work itself: Importing code's
// hand-off to a specialist and each specialist's answer to the coordinator, as import-client says.
// A project's instructions may leave out the specialists for kinds of file it doesn't hold, but
// never the project's own or the import's.
import { importCode, instructionSections, sectionIn, sectionMarkdown, type InstructionSection } from '@microquant/contracts/ai';
import { APP_VARIANTS, CLIENT_SKIPS, ENDPOINT_SECTIONS, endpointInstructions, importInstructions } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';

// The section's Markdown as the client's model follows it: each of its parts, by `##` heading,
// but the one it skips
const followedParts = (section: InstructionSection): string[] => {
  const parts = sectionMarkdown(sectionIn(section, APP_VARIANTS)).split(/\n(?=## )/);
  const kept = parts.filter((part) => !part.startsWith(`${CLIENT_SKIPS[section.id]}\n`));
  expect(kept.length, section.id).toBe(parts.length - (CLIENT_SKIPS[section.id] === undefined ? 0 : 1));
  return kept;
};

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
        for (const part of followedParts(section)) expect(read, section.id).toContain(part.trimEnd());
      }
    }
  });

  it("leave out only the parts the client's model skips, as import-client says: Importing code's hand-off and each specialist's Answer", () => {
    expect(Object.keys(CLIENT_SKIPS).sort()).toEqual([...importCode.instructions, ...importCode.specialists.map(({ section }) => section)].map(({ id }) => id).sort());
    const client = sectionMarkdown(sectionIn(importCode.mcp.instructions[0]!, APP_VARIANTS));
    expect(client).toContain("Importing code's step 1, which calls ask_specialist, is left out here");
    expect(client).toContain("Each specialist's Answer, to the coordinator, is left out too.");
    for (const specialist of importCode.specialists) {
      const instructions = importInstructions(specialist, APP_VARIANTS);
      expect(instructions).not.toContain('\n## Answer\n');
      expect(instructions).not.toContain('## 1. Hand the code to its specialist');
      expect(instructions).toContain('\n## 2. Build the dagboard\n');
    }
  });

  it("keep a project's own section and the import's, whichever specialists its files go to", () => {
    const project = importCode.specialists.find(({ id }) => id === 'project')!;
    for (const handedOn of [[], ['notebook'], ['python', 'spreadsheet']]) {
      const instructions = importInstructions(project, APP_VARIANTS, handedOn);
      for (const section of [...importCode.mcp.instructions, project.section, ...importCode.instructions]) {
        for (const part of followedParts(section)) expect(instructions, section.id).toContain(part.trimEnd());
      }
      for (const other of importCode.specialists.filter(({ id }) => id !== 'project')) {
        expect(instructions.includes(`# ${other.section.title}\n`)).toBe(handedOn.includes(other.id));
        if (handedOn.includes(other.id)) {
          for (const part of followedParts(other.section)) expect(instructions, other.id).toContain(part.trimEnd());
        }
      }
    }
  });
});
