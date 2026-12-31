// The tool loop's answer to a model answer cut off at the vendor's token limit: it drops the
// answer, counts its tokens, and asks the model once more for smaller steps. And its meter, which
// prices each answer at the model's list prices and stops the loop at the spend limit.

import { aiModelPrice } from '@microquant/contracts/assistant';
import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { AnswerTooLong, calls, says, ScriptedEngine, type EngineRequest } from '../../src/assistant/index.ts';
import { runToolLoop, Turns } from '../../src/assistant/loop.ts';
import { Meter, SpendLimitReached } from '../../src/assistant/meter.ts';

const USAGE = { input: 1000, cacheRead: 0, cacheWrite: 0, output: 16_000 };
const PRICE = { input: 1, cacheRead: 0.1, cacheWrite: 1.25, output: 10 };

const cutOff = (): never => {
  throw new AnswerTooLong(16_000, USAGE);
};

function loop(engine: ScriptedEngine, meter: Meter, ran: string[]) {
  return runToolLoop({
    engine, instructions: 'Be brief.', tools: [], messages: [{ role: 'user', parts: [{ type: 'text', text: 'Convert it' }] }],
    turns: new Turns(10, 'The conversion', 'an answer'), meter, who: 'The conversion', signal: new AbortController().signal,
    run: async (name) => {
      ran.push(name);
      return { output: 'ok' };
    },
  });
}

const textsOf = (request: EngineRequest | undefined): string[] =>
  (request?.messages ?? []).flatMap(({ parts }) => parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])));

describe('an answer cut off at the token limit', () => {
  it('is dropped, counted, and asked again for smaller steps after what the model last read', async () => {
    const engine = new ScriptedEngine([calls(['list_functions', {}]), cutOff, calls(['create_function', {}]), says('Done.')]);
    const meter = new Meter({ price: PRICE, who: 'The conversion' });
    const ran: string[] = [];
    const { last } = await loop(engine, meter, ran);

    expect(last).toEqual(says('Done.'));
    // None of the cut-off answer's calls ran
    expect(ran).toEqual(['list_functions', 'create_function']);
    // The retry sends the conversation as it was, with the note after the tool's result, in the same user message
    const retry = engine.requests[2]!;
    expect(retry.messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user']);
    expect(retry.messages[2]!.parts.map(({ type }) => type)).toEqual(['tool_result', 'text']);
    expect(textsOf(retry).at(-1)).toMatch(/^Your last answer was cut off at the token limit, so none of its operations ran/);
    expect(engine.requests[1]!.messages).toEqual(retry.messages.slice(0, 2).concat({ ...retry.messages[2]!, parts: retry.messages[2]!.parts.slice(0, 1) }));
    // The cut-off answer's tokens are billed all the same
    expect(meter.spent().tokens).toEqual(USAGE);
  });

  it('stops the loop when the next answer is cut off too, having counted both', async () => {
    const engine = new ScriptedEngine([cutOff, cutOff, says('unreachable')]);
    const meter = new Meter({ price: PRICE, who: 'The conversion' });
    const ran: string[] = [];
    const stopped = await loop(engine, meter, ran).catch((err: unknown) => err);

    expect(stopped).toBeInstanceOf(AnswerTooLong);
    expect(stopped).toMatchObject({ code: Code.RESOURCE_EXHAUSTED, message: "The model's answer was longer than 16000 tokens" });
    expect(engine.requests).toHaveLength(2);
    expect(meter.spent().tokens.output).toBe(32_000);
  });

  it('may happen again once an answer in between got through', async () => {
    const engine = new ScriptedEngine([cutOff, calls(['list_functions', {}]), cutOff, says('Done.')]);
    const ran: string[] = [];
    await expect(loop(engine, new Meter({ who: 'The conversion' }), ran)).resolves.toMatchObject({ last: says('Done.') });
    expect(ran).toEqual(['list_functions']);
  });
});

describe("the meter at GPT-5.4 mini's list prices", () => {
  it('costs an answer at its output price, and stops the next call at the spend limit', async () => {
    const usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 250_000 };
    const engine = new ScriptedEngine([{ ...calls(['list_functions', {}]), usage }, says('unreachable')]);
    const meter = new Meter({ price: aiModelPrice('openai', 'gpt-5.4-mini'), limit: 1, who: 'The conversion' });
    const ran: string[] = [];
    const stopped = await loop(engine, meter, ran).catch((err: unknown) => err);

    // 0.25 million output tokens at 4.5 a million
    expect(meter.spent().cost).toBeCloseTo(1.125, 10);
    expect(stopped).toBeInstanceOf(SpendLimitReached);
    expect(stopped).toMatchObject({
      code: Code.RESOURCE_EXHAUSTED,
      message: expect.stringMatching(/^The conversion stopped at its spend limit of \$1\.00, having spent about \$1\.13/),
    });
    // The first answer's tool ran, and no further call was made
    expect(ran).toEqual(['list_functions']);
    expect(engine.requests).toHaveLength(1);
  });
});
