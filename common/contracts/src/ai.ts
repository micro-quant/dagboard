// The AI operations, instructions and widget catalogue in ai/, typed for TypeScript engines
// such as single-user's own-key engine. They're plain JSON, so Go and Python engines read the same
// files directly, in the order ai/index.json lists them. A feature, such as importing code,
// reviewing it before it's trusted or creating the user's own widgets, adds its own
// operations and sections, which only the engines that serve it offer. An MCP endpoint offers the
// chat one more operation, read_instructions, which it answers itself.
//
// The loader is in ai/, one module per area, and re-exported here: the operations and their names
// in operations.ts; the instruction sections and their Markdown in instructions.ts; the features
// and the specialist tool in features.ts; the widget catalogue in widget-catalog.ts; and the
// variants that an engine turns on when its operations behave otherwise in variants.ts.

export {
  createWidgetsOperationNames, getOperation, importCodeMcpOperationNames, importCodeOperationNames, mcpOperationNames, mcpOperations,
  operationNames, operations, probeUrlCode, reviewCodeOperationNames, type CreateWidgetsOperationName, type ImportCodeMcpOperationName,
  type ImportCodeOperationName, type JsonSchema, type McpOperationName, type Operation, type OperationName, type ReviewCodeOperationName,
} from './ai/operations.ts';
export { instructionSections, instructionsMarkdown, sectionMarkdown, type InstructionSection } from './ai/instructions.ts';
export {
  createWidgets, features, importCode, reviewCode, SPECIALIST_TOOL, specialistTool, type Feature, type McpFeature, type Specialist,
} from './ai/features.ts';
export {
  describeWidgets, installedWidgetEntry, slotDataType, widgetCatalog, type Widget, type WidgetSetting, type WidgetSlot,
} from './ai/widget-catalog.ts';
export {
  addedGuide, addedOperations, operationIn, sectionIn, variants, type LineChange, type OperationChange, type Variant, type VariantAdds,
} from './ai/variants.ts';
