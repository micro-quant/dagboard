// The command line's options of the checks of the app in an AI client's frame (../mcp-app.ts).
import { parseArgs } from 'node:util';

export const { values: args } = parseArgs({
  options: { headed: { type: 'boolean', default: false }, dist: { type: 'string' }, step: { type: 'string', default: '180' } },
});
// The longest a step may take
export const STEP_MS = Number(args.step) * 1000;
