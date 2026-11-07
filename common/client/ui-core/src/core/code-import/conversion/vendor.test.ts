// The line on what the AI vendor gets of a conversion, by the code file's kind.
import { describe, expect, it } from 'vitest';

import { vendorLine } from './vendor.ts';

describe('what the vendor gets', () => {
  it("is the code, the data files read, the prompt and the results, with the user's key", () => {
    expect(vendorLine('Anthropic', 'report.py')).toBe(
      "Anthropic gets your code, the data files the assistant reads, your prompt and the Logic Bricks' results, with your key."
    );
  });

  it("is a workbook's formulas and layout and its tables' first rows", () => {
    expect(vendorLine('Anthropic', 'Book.XLSX')).toMatch(/^Anthropic gets the workbook's formulas and layout, its inputs, the first 10 rows of each table/);
  });

  it("is the org's AI provider's, without the user's key, whatever the code", () => {
    expect(vendorLine(undefined, 'book.xlsx')).toBe(vendorLine(undefined, undefined));
  });
});
