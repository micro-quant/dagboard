// What a conversion may cost, before it runs, with no AI call: asking the model would itself cost
// money, and a model guesses its own usage badly. The estimate follows the calls that a clean
// conversion makes (conversion.ts), each priced as the vendor caches a conversation's prefix:
//
// - the coordinator hands the file to its specialist, saves the dagboard of the specialist's
//   bricks, and hands it over: three calls, each sending the coordinator's instructions and tools;
// - the specialist reads the file, which answers with its code and the previews of its data files,
//   lists the bricks, which answers with the library's brief list, writes the bricks, up to
//   BRICKS_PER_ANSWER to an answer, and answers the coordinator;
// - a project's zip goes to the project specialist, which reads its overview and hands each file
//   of code to the specialist for its kind, in a context of its own.
//
// Each call's tokens are its characters over CHARS_PER_TOKEN, and each answer's are what it writes
// plus THINKING. That clean run is the low estimate. A real run checks its work, and fixes the
// bricks that fail their fixtures, so it makes more calls, and each sends a longer conversation:
// the high estimate is RETRIES times the low. The bricks a file becomes are a guess too: one for
// every two code cells of a notebook, one for every top-level function or class of a module, and a
// few for a workbook. The constants are those of `npm run estimate:conversion`, which runs the
// conversion itself with a scripted model in place of the vendor's.

import { unzipSync } from 'fflate';
import { costOf, type AiPrice, type AiUsage } from '@microquant/contracts/assistant';
import { TABLE_EXTENSIONS, WORKBOOK_EXTENSIONS, type ImportFile } from '@microquant/contracts/code-import';
import { COPIED_DATA_BYTES, promptChars, specialistFor } from './conversion.ts';

/** Characters per token, as Claude counted a real conversion's requests: about 3.6. */
const CHARS_PER_TOKEN = 3.6;
/** The tokens of thinking an answer takes, at the specialists' medium effort, beyond what it writes. */
const THINKING = 1500;
/** The bricks a specialist's answer writes at most, as its instructions ask. */
const BRICKS_PER_ANSWER = 3;
/** The tokens of the default library's brief list of bricks, which a specialist reads once. */
const LIBRARY_LIST_TOKENS = 25_000;
/** The most of a file's code that one brick holds, in characters, and what a brick adds to its code: its docstring, its fixtures and its handle(). */
const BRICK_CODE_CHARS = 4000;
const BRICK_EXTRA_CHARS = 1200;
/** The characters that checking a brick on its fixtures answers. */
const CHECK_CHARS = 500;
/** The characters of a specialist's answer to the coordinator, for each brick: its id and what it does. */
const ANSWER_CHARS = 200;
/** The characters of the dagboard that the coordinator saves, for each brick: its node, its wires and its widgets. */
const DAGBOARD_CHARS = 700;
/** The characters of the coordinator's first message, beside the user's prompt. */
const FIRST_MESSAGE_CHARS = 600;
/** The characters that a read answers for a data file larger than COPIED_DATA_BYTES: its first lines. */
const DATA_PREVIEW_CHARS = 4000;
/** The characters of a workbook that its analysis answers at most, and the bricks a workbook becomes, beside its loaders, which code writes. */
const WORKBOOK_CHARS = 60_000;
const WORKBOOK_BRICKS = 3;
/** The characters of a project's overview, for each file it lists. */
const OVERVIEW_CHARS_PER_FILE = 120;
/** How many times a clean run's cost a real one may take, as it checks and fixes its work. */
const RETRIES = 3;

const tokens = (chars: number): number => Math.ceil(chars / CHARS_PER_TOKEN);
const endsIn = (name: string, endings: readonly string[]): boolean => endings.some((e) => name.toLowerCase().endsWith(e));

/** A file of code, as its specialist reads it: the characters it reads, and the bricks it writes. */
interface CodeShape {
  specialist: string;
  chars: number;
  bricks: number;
}

/** One call of an agent: what it writes, and what its tools answer, in tokens. */
interface Step {
  output: number;
  answered: number;
}

/** The estimate's request: the file of code, its data files and the user's prompt. */
export interface EstimateRequest {
  code: ImportFile;
  data?: readonly ImportFile[];
  prompt?: string;
}

/** A clean run's cost, and a real run's at most, in US dollars, at `price`. */
export function estimateConversion({ code, data = [], prompt = '' }: EstimateRequest, price: AiPrice): { low: number; high: number } {
  const usage: AiUsage[] = [];
  const cached = new Set<string>();
  // A context's calls: the first reads the agent's instructions and tools from the cache when
  // another context of the agent sent them; each next one reads the call before it
  const context = (agent: string, first: number, steps: readonly Step[]) => {
    const prompt = tokens(promptChars(agent));
    let sent = prompt + first;
    let read = cached.has(agent) ? prompt : 0;
    cached.add(agent);
    for (const { output, answered } of steps) {
      usage.push({ input: 0, cacheRead: read, cacheWrite: sent - read, output: output + THINKING });
      read = sent;
      sent += output + answered;
    }
  };
  const dataChars = data.reduce((sum, { data: bytes }) => sum + (bytes.byteLength > COPIED_DATA_BYTES ? DATA_PREVIEW_CHARS : bytes.byteLength), 0);
  // A specialist's context for one file of code, and the tokens of its answer to who handed it
  const specialist = ({ specialist: agent, chars, bricks }: CodeShape): number => {
    const brick = tokens(Math.min(chars / bricks, BRICK_CODE_CHARS) + BRICK_EXTRA_CHARS);
    const answer = tokens(bricks * ANSWER_CHARS);
    const batches = Math.ceil(bricks / BRICKS_PER_ANSWER);
    context(agent, tokens(FIRST_MESSAGE_CHARS), [
      { output: 100, answered: tokens(chars + dataChars) },
      { output: 100, answered: LIBRARY_LIST_TOKENS },
      ...Array.from({ length: batches }, (_, i) => {
        const written = Math.min(BRICKS_PER_ANSWER, bricks - i * BRICKS_PER_ANSWER);
        return { output: written * brick, answered: tokens(written * CHECK_CHARS) };
      }),
      { output: answer, answered: 0 },
    ]);
    return answer;
  };

  const shapes = shapesOf(code);
  const bricks = shapes.reduce((sum, shape) => sum + shape.bricks, 0);
  let handedBack: number;
  if (endsIn(code.name, ['.zip'])) {
    // The project specialist reads the overview, and hands each file on, in a call of its own
    const answers = shapes.map(specialist);
    context('project', tokens(FIRST_MESSAGE_CHARS), [
      { output: 100, answered: tokens(shapes.length * OVERVIEW_CHARS_PER_FILE) },
      ...answers.map((answer) => ({ output: 200, answered: answer })),
      { output: tokens(bricks * ANSWER_CHARS), answered: 0 },
    ]);
    handedBack = tokens(bricks * ANSWER_CHARS);
  } else {
    handedBack = specialist(shapes[0]!);
  }
  context('coordinator', tokens(FIRST_MESSAGE_CHARS + prompt.length), [
    { output: 100, answered: handedBack },
    { output: tokens(bricks * DAGBOARD_CHARS), answered: 200 },
    { output: tokens(bricks * ANSWER_CHARS), answered: 200 },
  ]);
  const low = usage.reduce((sum, call) => sum + costOf(call, price), 0);
  return { low, high: low * RETRIES };
}

// The files of code that the conversion reads: the file itself, or a project's notebooks and
// workbooks, each handed on alone, and its modules, which the entry points that import them are
// read with, as one. Hidden folders, such as `.git` or `.ipynb_checkpoints`, and Python's caches
// and macOS's resource forks are left out, as the project specialist leaves them. A zip that can't
// be read is read as one module of its size.
function shapesOf(code: ImportFile): CodeShape[] {
  if (!endsIn(code.name, ['.zip'])) {
    return [shapeOf(code.name, code.data)];
  }
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(code.data, {
      filter: ({ name }) => specialistFor(name) !== undefined && !name.endsWith('/') && !name.split('/').some((part) => part.startsWith('.') || part.startsWith('__')),
    });
  } catch {
    return [{ specialist: 'python', chars: code.data.byteLength, bricks: 1 }];
  }
  const shapes = Object.entries(files).map(([name, data]) => shapeOf(name, data));
  const modules = shapes.filter(({ specialist }) => specialist === 'python');
  const handed = shapes.filter(({ specialist }) => specialist !== 'python');
  if (modules.length > 0) {
    handed.push({
      specialist: 'python',
      chars: modules.reduce((sum, { chars }) => sum + chars, 0),
      bricks: Math.max(1, Math.ceil(modules.reduce((sum, { bricks }) => sum + bricks, 0) / 2)),
    });
  }
  return handed.length > 0 ? handed : [{ specialist: 'python', chars: 0, bricks: 1 }];
}

// A file of code's shape: a notebook's code and Markdown cells, a module's text, or a workbook's
// analysis, at most WORKBOOK_CHARS
function shapeOf(name: string, data: Uint8Array): CodeShape {
  if (endsIn(name, [...WORKBOOK_EXTENSIONS, ...TABLE_EXTENSIONS])) {
    return { specialist: 'spreadsheet', chars: Math.min(data.byteLength, WORKBOOK_CHARS), bricks: WORKBOOK_BRICKS };
  }
  const text = new TextDecoder().decode(data);
  if (endsIn(name, ['.ipynb'])) {
    const cells = cellsOf(text);
    if (cells !== undefined) {
      const code = cells.filter(({ type }) => type === 'code');
      return {
        specialist: 'notebook',
        chars: cells.reduce((sum, { source }) => sum + source.length, 0),
        bricks: Math.max(1, Math.ceil(code.length / 2)),
      };
    }
  }
  const definitions = text.match(/^(?:async\s+)?(?:def|class)\s/gm)?.length ?? 0;
  return { specialist: specialistFor(name)?.id ?? 'python', chars: text.length, bricks: Math.max(1, definitions) };
}

// A notebook's code and Markdown cells, without their outputs, or undefined for a file that isn't one
function cellsOf(text: string): { type: string; source: string }[] | undefined {
  try {
    const { cells } = JSON.parse(text) as { cells?: { cell_type?: unknown; source?: unknown }[] };
    if (!Array.isArray(cells)) {
      return undefined;
    }
    return cells
      .filter(({ cell_type: type }) => type === 'code' || type === 'markdown')
      .map(({ cell_type: type, source }) => ({
        type: type as string,
        source: Array.isArray(source) ? source.join('') : typeof source === 'string' ? source : '',
      }));
  } catch {
    return undefined;
  }
}
