// The first-app tutorial's seven steps, each with its hints, the furthest part first, and whether
// it's done.
import { t } from '@microquant/model/core/i18n/locale';
import {
  AVERAGE_BRICK,
  INPUT_LABEL,
  PRICES_BRICK,
  searchFor,
} from './bricks.ts';
import { chartShows, fed, hasChart, idsOf } from './dagboard.ts';
import type { FirstAppHint, FirstAppStep } from './types.ts';

const TURN_EDIT_OFF: FirstAppHint = {
  anchor: 'dagboard-toolbar-edit',
  get text() {
    return t('Turn Edit off to use your app: its bricks compute then. While Edit is on, the inputs wait and nothing computes.');
  },
  when: ({ editMode }) => editMode,
};

// While Edit is off, a step that adds to the dagboard waits for it
export const TURN_EDIT_ON: FirstAppHint = {
  anchor: 'dagboard-toolbar-edit',
  get text() {
    return t('Turn Edit on to add to your app.');
  },
  when: ({ editMode }) => !editMode,
};

export const FIRST_APP_STEPS: FirstAppStep[] = [
  {
    id: 'input',
    get title() {
      return t('Add an input');
    },
    hints: [
      {
        anchor: 'node-editor-label',
        get text() {
          return t('Name it Ticker, then Save.');
        },
        fill: INPUT_LABEL,
        when: ({ editing }) => editing === 'inpWidget',
      },
      {
        anchor: 'input-widget-card-text-input',
        get text() {
          return t('Pick Text Input, since a ticker is a word, such as AAPL.');
        },
      },
      {
        anchor: 'dagboard-add-input',
        get text() {
          return t('Pick Input Brick: a value that the people using your app set.');
        },
      },
      {
        anchor: 'dagboard-add-floating',
        get text() {
          return t('Your app will chart made-up prices for a ticker. Click the + to add an input for the ticker.');
        },
      },
      TURN_EDIT_ON,
    ],
    done: (state) => idsOf(state, 'inpWidget').length > 0,
  },
  {
    id: 'brick',
    get title() {
      return t('Add a Logic Brick');
    },
    hints: [
      {
        anchor: 'function-widget-form',
        fill: searchFor(PRICES_BRICK),
        get text() {
          return t('Type pseudorandom_hloc, and pick {brick}. It makes up random daily prices for any ticker, not real ones.', { brick: PRICES_BRICK });
        },
      },
      {
        anchor: 'dagboard-add-logic',
        get text() {
          return t('Pick Logic Brick: Python that computes, yours or a library’s.');
        },
      },
      {
        anchor: 'dagboard-add-floating',
        get text() {
          return t('Click the + again, for a brick that makes the prices.');
        },
      },
      TURN_EDIT_ON,
    ],
    // Picked counts: its editor, open on it, is where the next step wires it
    done: (state) =>
      state.editing === 'function' || idsOf(state, 'function').length > 0,
  },
  {
    id: 'wire',
    get title() {
      return t('Wire the input to the brick');
    },
    hints: [
      {
        anchor: 'input-slot-connector-id',
        get text() {
          return t('Pick Ticker for id, so the brick reads your input. Set start_date to T-1Y and end_date to Today, then Save.');
        },
      },
      // The first input's link, which is id's
      {
        anchor: 'reference-toggle',
        get text() {
          return t('Turn on the link beside id, and pick Ticker. Set start_date to T-1Y and end_date to Today, then Save.');
        },
        when: ({ editing }) => editing !== 'vizWidget',
      },
      {
        anchor: 'dagboard-brick',
        get text() {
          return t('Click the brick to open it. It needs the ticker and its dates.');
        },
      },
      {
        anchor: 'dagboard-bricks-tab',
        get text() {
          return t('Your Logic Bricks are in the ƒx tab. Open it, then the brick.');
        },
      },
      TURN_EDIT_ON,
    ],
    done: (state) => fed(state, 'inpWidget', 'function').length > 0,
  },
  {
    id: 'compute',
    get title() {
      return t('Compute something from it');
    },
    hints: [
      {
        anchor: 'input-slot-connector-ts',
        get text() {
          return t('Pick {brick} for ts, the prices brick’s output, so the average reads its prices. Then Save.', { brick: PRICES_BRICK });
        },
        option: PRICES_BRICK,
      },
      {
        anchor: 'function-widget-form',
        fill: searchFor(AVERAGE_BRICK),
        get text() {
          return t('Type simple_moving_avg, and pick {brick}: the average of the last 12 closes.', { brick: AVERAGE_BRICK });
        },
      },
      {
        anchor: 'dagboard-add-logic',
        get text() {
          return t('Pick Logic Brick again.');
        },
      },
      {
        anchor: 'dagboard-add-floating',
        get text() {
          return t('Click the + for a second brick, which averages the prices. Graph shows the wire you just made.');
        },
      },
      TURN_EDIT_ON,
    ],
    done: (state) => fed(state, 'function', 'function').length > 0,
  },
  {
    id: 'chart',
    get title() {
      return t('Show it on a chart');
    },
    hints: [
      // Its last part first, once Edit is off, as the hints go furthest first
      {
        anchor: 'dagboard-inputs',
        get text() {
          return t('The bricks compute now: the chart shows made-up prices and their average, for the ticker in Ticker, or for none yet. Type one there, such as AAPL.');
        },
        when: (state) => hasChart(state) && !state.editMode,
      },
      { ...TURN_EDIT_OFF, when: (state) => hasChart(state) && state.editMode },
      {
        anchor: 'input-slot-connector-',
        get text() {
          return t('Pick {brick}, the average brick’s output, then Save.', { brick: AVERAGE_BRICK });
        },
        option: AVERAGE_BRICK,
        when: ({ editing }) => editing === 'vizWidget',
      },
      {
        anchor: 'input-widget-card-line-chart',
        get text() {
          return t('Pick Line Chart.');
        },
      },
      {
        anchor: 'dagboard-add-viz',
        get text() {
          return t('Pick Viz Brick: a chart, a table or a text that shows results.');
        },
      },
      {
        anchor: 'dagboard-add-floating',
        get text() {
          return t('Click the + to show the prices and their average on a chart.');
        },
        when: (state) => !hasChart(state),
      },
      TURN_EDIT_ON,
    ],
    done: chartShows,
  },
  {
    id: 'try',
    get title() {
      return t('Try it');
    },
    hints: [
      TURN_EDIT_OFF,
      {
        anchor: 'dagboard-inputs',
        get text() {
          return t('The chart shows made-up prices and their average, for no ticker until you type one. Type a ticker in Ticker, such as AAPL, and it computes again, as Refresh beside the inputs does.');
        },
      },
    ],
    done: ({ tried }) => tried,
  },
  {
    id: 'save',
    get title() {
      return t('Save and name it');
    },
    hints: [
      {
        anchor: 'save-dashboard-name-input',
        get text() {
          return t('Name your app, such as Prices, then Save.');
        },
      },
      {
        anchor: 'save-dashboard-button',
        get text() {
          return t('Save keeps your app, with a name of its own.');
        },
      },
    ],
    done: ({ saved }) => saved,
  },
];
