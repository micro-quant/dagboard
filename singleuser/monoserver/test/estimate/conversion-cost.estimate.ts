// Estimates what converting a notebook costs with an Anthropic key, without a key: the conversion
// runs as the app runs it, on the notebook given, with its instructions, tools and code, but a
// scripted model answers in place of the vendor's. The script is a clean run: the notebook
// specialist reads the notebook, lists the bricks, writes one brick for every two code cells, three
// to an answer, and hands them over; the coordinator saves a dagboard of them and hands it over.
// A real run takes more turns when a brick fails or the model checks its work, so a real run
// costs more than this. The script's library has one brick, so list_functions answers far less
// than the default library's list, and the fake analyser doesn't analyse the notebook, so the
// estimate leaves both out, and says so. Each request's tokens are its characters over CHARS_PER_TOKEN, cached as
// the vendor caches a conversation's prefix, and each answer's are its characters plus THINKING.
//
// ESTIMATE_FILE=path/to/notebook.ipynb npm run estimate:conversion --workspace @microquant/monoserver
//
// Without ESTIMATE_FILE it estimates bridge-core's sample notebook. ESTIMATE_BRICKS sets how many
// bricks the specialist writes, ESTIMATE_THINKING the tokens of thinking each answer takes, and
// ESTIMATE_OUT a file to write the calls to, in the shape of the app's AI-calls log.

import { readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { SPECIALIST_TOOL } from '@microquant/contracts/ai';
import { AI_PROVIDERS, costOf, type AiPrice } from '@microquant/contracts/assistant';
import { CONVERT_CODE, type ConvertCodeEvent } from '@microquant/contracts/code-import';
import { expect, it } from 'vitest';
import { calls, says, ScriptedEngine, type EngineFactory, type EngineMessage, type EngineRequest } from '../../src/assistant/index.ts';
import { keyed, monoserver } from '../assistant/setup.ts';
import { FakeAnalyser, sample } from '../code-import/fake-analyser.ts';
import { arc } from '../engine/builders.ts';

/** Characters per token, as Claude counted a real conversion's requests: about 3.6. */
const CHARS_PER_TOKEN = 3.6;
/** The tokens of thinking an answer takes, at the specialists' medium effort, beyond what it writes. */
const THINKING = Number(process.env.ESTIMATE_THINKING ?? 1500);
/** The bricks a specialist's answer writes at most, as its instructions ask. */
const BRICKS_PER_ANSWER = 3;
/** The most of a brick's code that the script copies from its cells, as a brick doesn't hold a cell's data. */
const BRICK_CHARS = 4000;

const PRICES = Object.fromEntries(AI_PROVIDERS.anthropic.models.map(({ id, price }) => [id, price])) as Record<string, AiPrice>;

interface Call {
  agent: string;
  model: string;
  tokens: { input: number; cacheRead: number; cacheWrite: number; output: number };
  sent: { instructions: number; tools: number; conversation: number };
}

const fileOf = (): { name: string; data: Uint8Array } => {
  const path = process.env.ESTIMATE_FILE;
  if (path === undefined || path === '') {
    return { name: 'sales_report.ipynb', data: sample('notebooks/sales_report.ipynb') };
  }
  // npm runs the script in the package's folder: a relative path is the caller's
  const full = resolve(process.env.INIT_CWD ?? process.cwd(), path);
  return { name: basename(full), data: new Uint8Array(readFileSync(full)) };
};

// The notebook's code cells' sources
function codeCells(data: Uint8Array): string[] {
  const { cells = [] } = JSON.parse(new TextDecoder().decode(data)) as { cells?: { cell_type: string; source: string | string[] }[] };
  return cells.filter(({ cell_type: type }) => type === 'code').map(({ source }) => (Array.isArray(source) ? source.join('') : source));
}

// A brick of the cells, as long as the code they hold: their code in a handle() that the fake runtime reads
function brickOf(cells: string[]): string {
  const body = cells.join('\n').slice(0, BRICK_CHARS).split('\n').map((line) => `    # ${line}`).join('\n');
  return `def handle(x):\n${body}\n    return 2 * x\n`;
}

const tokens = (chars: number): number => Math.round(chars / CHARS_PER_TOKEN);
const dollars = (cost: number): string => `$${cost.toFixed(2)}`;

it('estimates what the conversion of the notebook costs', async () => {
  const file = fileOf();
  const cells = codeCells(file.data);
  const count = Number(process.env.ESTIMATE_BRICKS ?? Math.max(1, Math.ceil(cells.length / 2)));
  const per = Math.ceil(cells.length / count);
  const bricks = Array.from({ length: count }, (_, i) => ({ name: `step_${i + 1}`, code: brickOf(cells.slice(i * per, (i + 1) * per)) }));
  const dagboardName = file.name.replace(/\.[^.]+$/, '').replace(/[^\w-]/g, '_');
  // In the form the instructions ask for: each function node names its brick, and the engine fills its slots
  const dagboard = {
    dag: {
      nodes: Object.fromEntries([
        [1, { function: { functionId: 'microquant/basics/one' } }],
        ...bricks.map(({ name }, i) => [i + 2, { function: { functionId: name } }]),
      ]),
      arcs: bricks.map((_, i) => arc(i + 1, '', i + 2, 'x')),
    },
    tabs: [{ name: 'Main' }],
  };
  const report = {
    resource_id: dagboardName,
    summary: `Converts ${file.name}.`,
    map: bricks.map(({ name }) => ({ file: file.name, step: name, bricks: [name], widgets: [], note: null })),
    checks: [],
    missing_packages: [],
  };
  const batches = Array.from({ length: Math.ceil(count / BRICKS_PER_ANSWER) }, (_, i) => bricks.slice(i * BRICKS_PER_ANSWER, (i + 1) * BRICKS_PER_ANSWER));
  const engine = new ScriptedEngine([
    calls([SPECIALIST_TOOL, { specialist: 'notebook', file: file.name, brief: '' }]),
    // The notebook specialist, in its own context
    calls(['read_code', { file: file.name, steps: null }]),
    calls(['list_runtime_environments', {}], ['list_functions', {}]),
    ...batches.map((batch) => calls(...batch.map(({ name, code }) => ['create_function', { name, code, runtime: 'microquant/pyodide' }] as [string, unknown]))),
    says(`## Bricks\n${bricks.map(({ name }) => `- ${name}: one step of the notebook, checked on its fixtures.`).join('\n')}`),
    // The coordinator again
    calls(['save_dagboard', { resource_id: dagboardName, dagboard_json: JSON.stringify(dagboard) }]),
    { role: 'assistant', parts: [{ type: 'text', text: 'Here is your dagboard.' }, ...calls(['import_bundle', report]).parts] },
  ]);

  // Each call, priced as the vendor caches: a context's next request reads the one before from the
  // cache, and writes the rest, and a context's first reads the instructions and tools that another
  // context of the same agent sent
  const made: Call[] = [];
  const contexts = new Map<string, number>();
  const prompts = new Set<string>();
  const factory: EngineFactory = (credentials) => ({
    reply: async (request: EngineRequest): Promise<EngineMessage> => {
      const answer = await engine.reply(request);
      const sent = { instructions: request.instructions.length, tools: JSON.stringify(request.tools).length, conversation: JSON.stringify(request.messages).length };
      const total = tokens(sent.instructions + sent.tools + sent.conversation);
      const prompt = request.instructions + JSON.stringify(request.tools);
      const context = `${prompt}\n${JSON.stringify(request.messages[0])}`;
      const cached = contexts.get(context) ?? (prompts.has(prompt) ? tokens(prompt.length) : 0);
      contexts.set(context, total);
      prompts.add(prompt);
      made.push({
        agent: request.instructions.includes('# Importing a notebook\n') ? 'The notebook specialist' : 'The conversion',
        model: 'managed' in credentials ? 'managed' : credentials.model,
        tokens: { input: 0, cacheRead: cached, cacheWrite: total - cached, output: tokens(JSON.stringify(answer.parts).length) + THINKING },
        sent,
      });
      return answer;
    },
  });

  const { client } = monoserver(factory, { analyser: new FakeAnalyser() });
  const events: ConvertCodeEvent[] = [];
  for await (const event of client.stream(CONVERT_CODE, { code: file, prompt: '' }, { metadata: keyed('claude-opus-5-5') })) {
    events.push(event as ConvertCodeEvent);
  }
  const failed = events.filter((event) => event.type === 'operation' && event.error !== undefined);

  const priced = made.map((call) => ({ ...call, cost: costOf(call.tokens, PRICES[call.model] ?? PRICES['claude-opus-5-5']!) }));
  const onOpus = made.reduce((sum, call) => sum + costOf(call.tokens, PRICES['claude-opus-5-5']!), 0);
  const total = priced.reduce((sum, { cost }) => sum + cost, 0);
  const lines = [
    '',
    `Estimated cost of converting ${file.name} (${file.data.byteLength.toLocaleString('en-US')} bytes, ${cells.length} code cells, ${count} bricks)`,
    '',
    'Agent                    Model              Read     Written   Output    Cost',
    ...priced.map(({ agent, model, tokens: { cacheRead, cacheWrite, output }, cost }) =>
      [agent.padEnd(24), model.padEnd(18), String(cacheRead).padStart(8), String(cacheWrite).padStart(9), String(output).padStart(8), dollars(cost).padStart(8)].join(' ')),
    '',
    `${made.length} calls, about ${dollars(total)} as the app runs it now (Claude Sonnet 5.5 throughout for an Opus key).`,
    `The same calls on Claude Opus 5.5 would cost about ${dollars(onOpus)}.`,
    'A clean run: a real one makes more calls when a brick fails or the model checks its work, so expect more.',
    "Left out: analyze_code's answer, and the default library's list of bricks, which the script's library of one brick",
    'keeps short: together about 30,000 tokens more for the specialist, roughly $0.10 to $0.20.',
    ...(failed.length > 0 ? ['', 'Operations that failed in the script (they cost a call each in a real run too):', ...failed.map((event) => `- ${JSON.stringify(event)}`)] : []),
    '',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
  const out = process.env.ESTIMATE_OUT;
  if (out !== undefined && out !== '') {
    const at = new Date().toISOString();
    writeFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), out), JSON.stringify({
      savedAt: at,
      total: { cost: total, ...['input', 'cacheRead', 'cacheWrite', 'output'].reduce((sum, key) => ({ ...sum, [key]: made.reduce((s, call) => s + call.tokens[key as 'input'], 0) }), {}) },
      calls: priced.map((call) => ({ at, vendor: 'anthropic', ...call })),
    }, null, 2));
  }
  expect(made.length).toBeGreaterThan(0);
});
