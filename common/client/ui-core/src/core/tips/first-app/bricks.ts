// The names the first-app tutorial builds with: the library bricks, and the input's.

/** The library bricks it builds with, as the brick picker names them */
export const PRICES_BRICK = 'feeds.mock.pseudorandom_hloc';
export const AVERAGE_BRICK = 'ta.simple_moving_avg';
/**
 * A feed of real prices, with the same inputs, that the end names to swap in for the made-up ones:
 * keyless, and one the single-user app runs in the browser
 */
export const REAL_PRICES_BRICK = 'feeds.coinbase.hloc_ts';

/** The name it gives the input */
export const INPUT_LABEL = 'Ticker';

/** What to type in the brick picker for the brick: its name, without its folders */
export const searchFor = (brick: string) =>
  brick.slice(brick.lastIndexOf('.') + 1);
