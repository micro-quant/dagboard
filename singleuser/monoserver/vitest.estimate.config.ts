// The cost estimate of a conversion (npm run estimate:conversion), which no suite runs: it prints
// what converting a notebook would cost, with a scripted model in place of the vendor's
// (test/estimate/conversion-cost.estimate.ts).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/estimate/**/*.estimate.ts'],
    testTimeout: 300_000,
    reporters: ['dot'],
  },
});
