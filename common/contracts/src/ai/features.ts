// The features: importing code, reviewing it before it's trusted and creating the user's own
// widgets. Each adds its own operations and instruction sections, which an engine offers only
// where it serves the feature, besides the operations and sections every chat gets, and some
// hand files to specialists with the tool here.
import index from '../../ai/index.json' with { type: 'json' };
import analyzeCode from '../../ai/operations/analyze_code.json' with { type: 'json' };
import analyzeProject from '../../ai/operations/analyze_project.json' with { type: 'json' };
import analyzeSheet from '../../ai/operations/analyze_sheet.json' with { type: 'json' };
import createWidget from '../../ai/operations/create_widget.json' with { type: 'json' };
import getWidget from '../../ai/operations/get_widget.json' with { type: 'json' };
import importBundle from '../../ai/operations/import_bundle.json' with { type: 'json' };
import readCode from '../../ai/operations/read_code.json' with { type: 'json' };
import readSheet from '../../ai/operations/read_sheet.json' with { type: 'json' };
import startImport from '../../ai/operations/start_import.json' with { type: 'json' };
import submitReview from '../../ai/operations/submit_review.json' with { type: 'json' };
import validateWidget from '../../ai/operations/validate_widget.json' with { type: 'json' };
import { inOrder } from './in-order.ts';
import { featureSections, type InstructionSection } from './instructions.ts';
import {
  withSchemas,
  type CreateWidgetsOperationName,
  type ImportCodeMcpOperationName,
  type ImportCodeOperationName,
  type JsonSchema,
  type Operation,
  type ReviewCodeOperationName,
} from './operations.ts';

/** A subagent of a feature, which works on one kind of file with its own section. */
export interface Specialist {
  id: string;
  /** The file name extensions it takes, such as `.ipynb`. */
  extensions: string[];
  section: InstructionSection;
  /** The specialists it hands files to in turn, by id, as the project specialist hands a project's files on; empty for most. */
  specialists: readonly string[];
}

/**
 * What an MCP app offers of a feature, such as dagboard.ai's app in an AI client's frame,
 * which holds the feature's files, while the client's model coordinates it and does the
 * specialists' work itself.
 */
export interface McpFeature<Name extends string = string> {
  /** Its tools, besides the chat's operations. */
  operations: readonly Operation<Name>[];
  /** The sections that tell the client's model how it differs from the feature's own. */
  instructions: readonly InstructionSection[];
}

/**
 * A feature's own operations and sections, which an engine offers only where it serves the
 * feature, besides the operations and sections every chat gets.
 */
export interface Feature<Name extends string = string> {
  operations: readonly Operation<Name>[];
  /** The sections of the feature's coordinating agent. */
  instructions: readonly InstructionSection[];
  /** The specialists it hands files to, each with its section. */
  specialists: readonly Specialist[];
  /** What an MCP app offers of it; absent where none does. */
  mcp?: McpFeature;
}

const importCodeOperations = [startImport, analyzeCode, readCode, analyzeProject, analyzeSheet, readSheet, importBundle];

/**
 * Importing a notebook, a Python module or an Excel workbook as a dagboard for the user to review,
 * or a project as a zip, whose specialist hands its files to the notebook's and the
 * module's. An MCP app offers it too, starting with start_import, which hands
 * it the files.
 */
export const importCode: Feature<ImportCodeOperationName> & { mcp: McpFeature<ImportCodeMcpOperationName> } = {
  operations: inOrder<Operation<ImportCodeOperationName>>(index.features.import_code.operations, importCodeOperations, 'name').map(withSchemas),
  instructions: inOrder<InstructionSection>(index.features.import_code.instructions, featureSections, 'id'),
  specialists: index.features.import_code.specialists.map(({ id, instructions, extensions, specialists = [] }) => ({
    id,
    extensions,
    section: inOrder<InstructionSection>([instructions], featureSections, 'id')[0]!,
    specialists,
  })),
  mcp: {
    operations: inOrder<Operation<ImportCodeMcpOperationName>>(index.features.import_code.mcp.operations, importCodeOperations, 'name').map(withSchemas),
    instructions: inOrder<InstructionSection>(index.features.import_code.mcp.instructions, featureSections, 'id'),
  },
};

/**
 * Reviewing code from outside the workspace before the user trusts it, with the user's own key:
 * one model turn, whose answer is submit_review's arguments, shown beside the static
 * findings that bridge_core.scan gives (code-scan.json).
 */
export const reviewCode: Feature<ReviewCodeOperationName> = {
  operations: inOrder<Operation<ReviewCodeOperationName>>(index.features.review_code.operations, [submitReview], 'name'),
  instructions: inOrder<InstructionSection>(index.features.review_code.instructions, featureSections, 'id'),
  specialists: [],
};

const createWidgetsOperations = [createWidget, getWidget, validateWidget];

/**
 * Creating the user's own Input and Viz Bricks, widget packages whose code the model writes:
 * operations and a section that an engine adds to its chat where it installs widget
 * packages, the single-user one for now. An MCP app offers its operations too,
 * and read_instructions gives its section.
 */
export const createWidgets: Feature<CreateWidgetsOperationName> & { mcp: McpFeature<CreateWidgetsOperationName> } = {
  operations: inOrder<Operation<CreateWidgetsOperationName>>(index.features.create_widgets.operations, createWidgetsOperations, 'name'),
  instructions: inOrder<InstructionSection>(index.features.create_widgets.instructions, featureSections, 'id'),
  specialists: [],
  mcp: {
    operations: inOrder<Operation<CreateWidgetsOperationName>>(index.features.create_widgets.mcp.operations, createWidgetsOperations, 'name'),
    instructions: inOrder<InstructionSection>(index.features.create_widgets.mcp.instructions, featureSections, 'id'),
  },
};

/** The features, by name, as ai/index.json lists them. */
export const features = { import_code: importCode, review_code: reviewCode, create_widgets: createWidgets } as const;

/** The tool with which a feature's coordinating agent hands a file to a specialist. */
export const SPECIALIST_TOOL = 'ask_specialist';

/**
 * The tool with which the feature's coordinating agent hands a file to one of its specialists: a
 * subagent with its own context, its section, the operations that don't write and create_function,
 * whose answer is the tool's result. Each engine that serves the feature runs it.
 * @param from the specialist that hands files on in turn, to its own specialists; the coordinator when left out
 */
export function specialistTool(feature: Feature, from?: Specialist): { name: string; description: string; inputSchema: JsonSchema } {
  const specialists = from === undefined ? feature.specialists : feature.specialists.filter(({ id }) => from.specialists.includes(id));
  const kinds = specialists.map(({ id, extensions }) => `${id} for ${extensions.join(' and ')} files`).join(', ');
  return {
    name: SPECIALIST_TOOL,
    description:
      'Hand a file to the specialist for its kind, which analyses it, splits it into literal data, inputs, ' +
      'visualizations and core logic, writes and checks the bricks for its logic, and answers with what it did. ' +
      `The specialists are ${kinds}.`,
    inputSchema: {
      type: 'object',
      properties: {
        specialist: {
          type: 'string',
          description: "The specialist for the file's kind.",
          enum: specialists.map(({ id }) => id),
        },
        file: { type: 'string', description: "The file's name, exactly as the import names it, or a file of a project's zip as <zip>/<path>." },
        brief: {
          type: 'string',
          description: "What the specialist needs besides the file: the user's prompt, the data files with their sizes, and anything to redo.",
        },
      },
      required: ['specialist', 'file', 'brief'],
      additionalProperties: false,
    },
  };
}
