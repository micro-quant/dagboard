// What a conversion may cost, before it runs: estimateConversion, on bridge-core's samples and on
// notebooks made to size, and singleuser.CodeImport/Estimate, which prices it at the model the
// conversion runs on, with no AI call.
import { AI_PROVIDERS, type AiPrice } from '@microquant/contracts/assistant';
import { CONFIRM_CONVERSION_ABOVE, ESTIMATE_CONVERSION, type ConversionEstimate } from '@microquant/contracts/code-import';
import { describe, expect, it, vi } from 'vitest';
import { estimateConversion } from '../../src/code-import/estimate.ts';
import { keyed, monoserver } from '../assistant/setup.ts';
import { sample } from './fake-analyser.ts';

const priceOf = (model: string): AiPrice => AI_PROVIDERS.anthropic.models.find(({ id }) => id === model)!.price!;
const SONNET = priceOf('claude-sonnet-5-5');
const OPUS = priceOf('claude-opus-5-5');

/** A notebook of `cells` code cells, each of `lines` lines of code. */
function notebook(cells: number, lines = 10): Uint8Array {
  const source = Array.from({ length: lines }, (_, i) => `value_${i} = compute(${i}, data)  # step ${i}\n`);
  const json = { cells: Array.from({ length: cells }, () => ({ cell_type: 'code', source, outputs: [{ data: { 'image/png': 'x'.repeat(50_000) } }] })) };
  return new TextEncoder().encode(JSON.stringify(json));
}

describe('estimateConversion', () => {
  it("prices the sample notebook's clean run near what the scripted conversion of it costs, and a real run at most three times that", () => {
    const { low, high } = estimateConversion({ code: { name: 'sales_report.ipynb', data: sample('notebooks/sales_report.ipynb') } }, SONNET);
    // `npm run estimate:conversion` scripts the conversion of this notebook at about $0.19 on
    // Sonnet 5.5, leaving out the library's list of bricks, which adds $0.10 to $0.20
    expect(low).toBeGreaterThan(0.2);
    expect(low).toBeLessThan(0.6);
    expect(high).toBeCloseTo(low * 3);
    expect(high).toBeLessThan(CONFIRM_CONVERSION_ABOVE);
  });

  it("grows with the notebook's code, not its outputs, and asks above the threshold for a large notebook", () => {
    const estimate = (cells: number) => estimateConversion({ code: { name: 'n.ipynb', data: notebook(cells) } }, SONNET);
    const small = estimate(4);
    const large = estimate(60);
    expect(large.low).toBeGreaterThan(small.low * 2.5);
    expect(small.high).toBeLessThan(CONFIRM_CONVERSION_ABOVE);
    expect(large.high).toBeGreaterThan(CONFIRM_CONVERSION_ABOVE);
    // Outputs, such as a chart's image, aren't read
    const withOutputs = notebook(4);
    const withoutOutputs = new TextEncoder().encode(new TextDecoder().decode(withOutputs).replace(/"x+"/g, '""'));
    expect(estimateConversion({ code: { name: 'n.ipynb', data: withoutOutputs } }, SONNET).low).toBeCloseTo(small.low);
  });

  it("costs more at a dearer model's prices", () => {
    const code = { name: 'sales_report.ipynb', data: sample('notebooks/sales_report.ipynb') };
    expect(estimateConversion({ code }, OPUS).low).toBeGreaterThan(estimateConversion({ code }, SONNET).low * 1.5);
  });

  it("estimates a module, a workbook, a CSV file and a project's zip, and counts the data files' previews", () => {
    for (const [name, path] of [
      ['portfolio_report.py', 'modules/portfolio_report.py'],
      ['sales.xlsx', 'workbooks/sales.xlsx'],
      ['regional_sales.csv', 'workbooks/regional_sales.csv'],
      ['sales_project.zip', 'projects/sales_project.zip'],
    ] as const) {
      const { low, high } = estimateConversion({ code: { name, data: sample(path) } }, SONNET);
      expect(low, name).toBeGreaterThan(0.05);
      expect(high, name).toBeLessThan(CONFIRM_CONVERSION_ABOVE * 2);
    }
    const code = { name: 'sales_report.ipynb', data: sample('notebooks/sales_report.ipynb') };
    const alone = estimateConversion({ code }, SONNET).low;
    const big = { name: 'big.csv', data: new Uint8Array(1_000_000) };
    const withData = estimateConversion({ code, data: [big] }, SONNET).low;
    expect(withData).toBeGreaterThan(alone);
    // A large data file is read as its first lines only
    expect(withData - alone).toBeLessThan(0.05);
  });

  it('reads a zip it can\'t unpack, and a notebook that isn\'t JSON, by their size', () => {
    const junk = new TextEncoder().encode('not a zip, nor a notebook');
    expect(estimateConversion({ code: { name: 'p.zip', data: junk } }, SONNET).low).toBeGreaterThan(0);
    expect(estimateConversion({ code: { name: 'n.ipynb', data: junk } }, SONNET).low).toBeGreaterThan(0);
  });
});

describe(ESTIMATE_CONVERSION, () => {
  const code = { name: 'sales_report.ipynb', data: sample('notebooks/sales_report.ipynb') };

  it('prices a conversion at the model it runs on: Sonnet 5.5 for an Opus key, and makes no AI call', async () => {
    const engines = vi.fn();
    const { client } = monoserver(engines);
    const onOpus = (await client.unary(ESTIMATE_CONVERSION, { code, prompt: '' }, { metadata: keyed('claude-opus-5-5') })) as ConversionEstimate;
    const onSonnet = (await client.unary(ESTIMATE_CONVERSION, { code, prompt: '' }, { metadata: keyed('claude-sonnet-5-5') })) as ConversionEstimate;
    expect(onOpus).toEqual(estimateConversion({ code }, SONNET));
    expect(onSonnet).toEqual(onOpus);
    expect(engines).not.toHaveBeenCalled();
  });

  it('gives no estimate for a repo, without a key, or on managed AI, and refuses a request that isn\'t one', async () => {
    const { client } = monoserver(vi.fn());
    expect(await client.unary(ESTIMATE_CONVERSION, { repo: 'https://github.com/a/b', prompt: '' }, { metadata: keyed('claude-opus-5-5') })).toEqual({});
    expect(await client.unary(ESTIMATE_CONVERSION, { code, prompt: '' }, { metadata: {} })).toEqual({});
    await expect(client.unary(ESTIMATE_CONVERSION, { prompt: '' }, { metadata: keyed('claude-opus-5-5') })).rejects.toMatchObject({ code: 3 });
  });
});
