// The authoring instructions, read from ai/instructions/: the sections every chat gets, in the
// order ai/index.json lists them, the sections of the features that only some engines serve
// (features.ts), and each as Markdown, such as a system prompt, with the changes of the variants
// an engine turns on (variants.ts).
import index from '../../ai/index.json' with { type: 'json' };
import apps from '../../ai/instructions/apps.json' with { type: 'json' };
import bricks from '../../ai/instructions/bricks.json' with { type: 'json' };
import buildGuide from '../../ai/instructions/build-guide.json' with { type: 'json' };
import dagboards from '../../ai/instructions/dagboards.json' with { type: 'json' };
import importClient from '../../ai/instructions/import-client.json' with { type: 'json' };
import importNotebook from '../../ai/instructions/import-notebook.json' with { type: 'json' };
import importProject from '../../ai/instructions/import-project.json' with { type: 'json' };
import importPython from '../../ai/instructions/import-python.json' with { type: 'json' };
import importSpreadsheet from '../../ai/instructions/import-spreadsheet.json' with { type: 'json' };
import importing from '../../ai/instructions/import.json' with { type: 'json' };
import layout from '../../ai/instructions/layout.json' with { type: 'json' };
import linkBricks from '../../ai/instructions/link-bricks.json' with { type: 'json' };
import usingOperations from '../../ai/instructions/operations.json' with { type: 'json' };
import reviewing from '../../ai/instructions/review.json' with { type: 'json' };
import writingWidgets from '../../ai/instructions/widgets.json' with { type: 'json' };
import { inOrder } from './in-order.ts';
import { sectionIn } from './variants.ts';

/** One section of the authoring instructions. */
export interface InstructionSection {
  id: string;
  title: string;
  /** When to read it, such as an MCP prompt's or resource's description. */
  description: string;
  /** The section's Markdown, one line per item, without its title. */
  markdown: string[];
}

/** Every instruction section, in order. */
export const instructionSections: readonly InstructionSection[] = inOrder<InstructionSection>(
  index.instructions,
  [usingOperations, bricks, linkBricks, dagboards, layout, apps],
  'id',
);

/** The features' sections, which each feature picks its own from by id. */
export const featureSections = [importing, importNotebook, importPython, importSpreadsheet, importProject, importClient, buildGuide, reviewing, writingWidgets];

/** A section as one Markdown document, under its title. */
export function sectionMarkdown(section: InstructionSection): string {
  return `# ${section.title}\n\n${section.markdown.join('\n')}\n`;
}

/**
 * The instructions as one Markdown document, such as a system prompt.
 * @param ids the sections to include, by id, a feature's among them; every section of every chat when left out
 * @param variants the variants whose changes the sections take, by id (variants.ts); none when left out
 */
export function instructionsMarkdown(ids?: readonly string[], variants: readonly string[] = []): string {
  const known = [...instructionSections, ...featureSections];
  const sections = ids
    ? ids.map((id) => {
        const section = known.find((s) => s.id === id);
        if (!section) throw new Error(`no instruction section ${id}`);
        return section;
      })
    : instructionSections;
  return sections.map((section) => sectionMarkdown(sectionIn(section, variants))).join('\n');
}
