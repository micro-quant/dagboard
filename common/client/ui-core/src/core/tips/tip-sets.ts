// The first-use tips' content: short sets of tips that point at a control, each set shown
// once, on its trigger, the dialogs' too, such as the brick picker's. Each tip names its anchor, the `data-tour` of the control it points at, and
// a tip whose anchor isn't on screen is skipped, as is one whose anchor's replacement is on screen,
// such as the main menu's Edit beside the dagboard's toolbar. An edition adds its own tips through
// its shell slots, and the `dagboard-view` set ends with "Explain this dagboard" when the assistant
// can answer.

import { t } from '@microquant/model/core/i18n/locale';
import type { FirstAppHint, FirstAppStepId } from './first-app.ts';
import type { TipSetId } from './tip-set-ids.ts';

export { TIP_SETS, type TipSetId } from './tip-set-ids.ts';

/** The editions, for a tip that applies to some of them only. */
type Edition = 'single-user' | 'studio';

export interface Tip {
  /** The `data-tour` of the control it points at. */
  anchor: string;
  /**
   * The `data-tour` of a control that replaces its anchor's, as the toolbar's Edit does the main
   * menu's: the tip is skipped while that control is on screen.
   */
  replacedBy?: string;
  title: string;
  /** One to three sentences. */
  text: string;
  /** The editions it applies to. Without them, every edition. */
  editions?: Edition[];
  /** What it offers besides Next: "Explain this dagboard", which asks the assistant. */
  action?: 'explain-dagboard';
}

/** The edition's part of the tips, from its shell slots. */
export interface EditionTips {
  /** The edition, for the tips that apply to some editions only. */
  edition: Edition;
  /** The tips it adds to the end of a set, such as single-user's Share. */
  added?: Partial<Record<TipSetId, Tip[]>>;
  /**
   * The first-app tutorial's hints it puts before a step's own, such as studio's save
   * form's bucket.
   */
  firstApp?: Partial<Record<FirstAppStepId, FirstAppHint[]>>;
  /**
   * Make, which the tutorial's end offers, such as the single-user app's Make dialog. Without it,
   * the end opens a new brick's page.
   */
  make?: () => void;
}

// The node editors' tips that each of them has
const EDITOR_SAVE: Tip = {
  anchor: 'node-editor-save-button',
  get title() {
    return t('Save');
  },
  get text() {
    return t('Save puts your changes in the dagboard, which shows them as unsaved changes until you save it too.');
  },
};
const WIDGET_LABEL: Tip = {
  anchor: 'node-editor-label',
  get title() {
    return t('Label');
  },
  get text() {
    return t('The label names it on the dagboard, in the graph and in the lists of links of other bricks.');
  },
};

export const TIPS: Record<TipSetId, Tip[]> = {
  'brick-picker': [
    {
      anchor: 'brick-picker-select',
      get title() {
        return t('Pick a brick');
      },
      get text() {
        return t("Type part of a brick's name to find it among your bricks and the libraries'. Each shows what it does under its name.");
      },
    },
    {
      anchor: 'brick-picker-select',
      get title() {
        return t('Then its editor');
      },
      get text() {
        return t('Once you pick one, its editor opens, where you link its inputs. Nothing is added until you save it there.');
      },
    },
  ],
  'logic-brick-editor': [
    {
      anchor: 'node-editor-selected-node-text',
      get title() {
        return t('The brick');
      },
      get text() {
        return t('Click its name to put another brick in its place, keeping the links that still fit.');
      },
    },
    {
      anchor: 'node-editor-inputs',
      get title() {
        return t('Linked or fixed inputs');
      },
      get text() {
        return t('Each input takes its value from another brick or widget, with its switch on, or from a fixed value you enter, with it off.');
      },
    },
    {
      anchor: 'node-editor-tabs',
      get title() {
        return t('Outputs and Settings');
      },
      get text() {
        return t("Outputs gives each result an alias, its name in the lists of links of other bricks. Settings has how often the brick runs again.");
      },
    },
    EDITOR_SAVE,
  ],
  'viz-brick-editor': [
    {
      anchor: 'node-editor-selected-node-text',
      get title() {
        return t('Its type');
      },
      get text() {
        return t('Click its type to switch to another Viz Brick. Those that match its inputs and outputs come first.');
      },
    },
    WIDGET_LABEL,
    {
      anchor: 'node-editor-inputs',
      get title() {
        return t('What it shows');
      },
      get text() {
        return t("Link each input to a brick's or a widget's result, or turn its switch off to enter a fixed value.");
      },
    },
    {
      anchor: 'node-editor-tabs',
      get title() {
        return t('Settings');
      },
      get text() {
        return t('Settings, and CSS where it has them, change how it looks.');
      },
    },
    EDITOR_SAVE,
  ],
  'input-brick-editor': [
    {
      anchor: 'node-editor-selected-node-text',
      get title() {
        return t('Its type');
      },
      get text() {
        return t('Click its type to switch to another Input Brick. Those that match its inputs and outputs come first.');
      },
    },
    WIDGET_LABEL,
    {
      anchor: 'node-editor-tabs',
      get title() {
        return t('Its value');
      },
      get text() {
        return t("What someone enters in it is its output, which bricks link their inputs to. Settings, where it has them, change how it works and looks.");
      },
    },
    EDITOR_SAVE,
  ],
  'dagboard-view': [
    {
      anchor: 'dagboard-inputs',
      get title() {
        return t('Inputs change the results');
      },
      get text() {
        return t('Change an input, and the bricks that read it compute again. The charts and tables show the new results.');
      },
    },
    {
      anchor: 'dagboard-refresh',
      get title() {
        return t('Refresh');
      },
      get text() {
        return t('Refresh computes the whole dagboard again, with the inputs as they are.');
      },
    },
    // The toolbar's, where the edition shows it, else the main menu's
    {
      anchor: 'dagboard-toolbar-edit',
      get title() {
        return t('Edit');
      },
      get text() {
        return t('Edit turns on edit mode, where you move and resize the widgets and add inputs and bricks. Turn it off to leave.');
      },
    },
    {
      anchor: 'Open settings',
      replacedBy: 'dagboard-toolbar-edit',
      get title() {
        return t('Edit');
      },
      get text() {
        return t('To change the dagboard, pick Edit Dagboard in this menu, or right-click the dagboard.');
      },
    },
    {
      anchor: 'dagboard-toolbar-graph',
      get title() {
        return t('Graph');
      },
      get text() {
        return t("Graph shows the bricks and the wires between them, with each brick's state, above the dagboard or alone. With Edit on, you can change the graph too.");
      },
    },
    // Share's PDF tab, which took the toolbar's PDF button's place, and the menus' View
    // Report and Edit Report's
    {
      anchor: 'dagboard-toolbar-share',
      get title() {
        return t('Share and PDF');
      },
      get text() {
        return t("Share's PDF tab prints the dagboard, or saves it as a PDF file, lays it out as a report, or edits the report's layout. Where the dagboard can be shared, its Link tab gives the link that opens it.");
      },
    },
    {
      anchor: 'Open settings',
      replacedBy: 'dagboard-toolbar-share',
      get title() {
        return t('Report and PDF');
      },
      get text() {
        return t("Right-click the dagboard and pick Share…: its PDF tab prints the dagboard, or saves it as a PDF file, lays it out as a report, or edits the report's layout.");
      },
    },
  ],
  'dagboard-edit': [
    {
      anchor: 'dagboard-add-floating',
      get title() {
        return t('Add');
      },
      get text() {
        return t('The + adds an Input Brick, a Logic Brick that computes, a Link Brick that reads or writes data, or a Viz Brick that shows results. Right-clicking the dagboard offers them too. A Viz Brick goes in the panel you clicked last, and the menu also adds one in a new panel.');
      },
    },
    {
      anchor: 'output-panel-0',
      get title() {
        return t('Layout');
      },
      get text() {
        return t('Drag a widget to move it, and pull its corner to resize it.');
      },
    },
    {
      anchor: 'dagboard-toolbar-graph',
      get title() {
        return t('Graph');
      },
      get text() {
        return t('With Edit on, Graph changes the wires: drag from an output to an input. A double-click on the graph adds a node there.');
      },
    },
    {
      anchor: 'dagboard-toolbar-edit',
      get title() {
        return t('Save and Discard');
      },
      get text() {
        return t('Your changes show as Unsaved changes, with Save and Discard. Turn Edit off to see the dagboard as it will be saved, computed with them.');
      },
    },
  ],
  'dagboard-graph': [
    {
      anchor: 'dagboard-graph',
      get title() {
        return t('Nodes are bricks, wires are data');
      },
      get text() {
        return t("Each node is a brick or a widget. A wire carries a value from one node's output to another's input.");
      },
    },
    {
      anchor: 'graph-node',
      get title() {
        return t('Inputs and results');
      },
      get text() {
        return t('Click a node to see its inputs and its results, and to change its settings.');
      },
    },
    {
      anchor: 'dagboard-add-floating',
      get title() {
        return t('The brick picker');
      },
      get text() {
        return t('The + adds a node in the middle of the graph, and its Logic Brick and Link Brick open the brick picker, where you pick one of your bricks or a library brick.');
      },
    },
  ],
  'brick-editor': [
    {
      anchor: 'monaco-editor',
      get title() {
        return t('handle()');
      },
      get text() {
        return t('A brick is a function named handle. Its arguments are the inputs, and what it returns is the output.');
      },
    },
    // A brick is Python in studio, and Python or R in the single-user edition, where an R
    // brick says its types and its help in roxygen tags
    {
      anchor: 'monaco-editor',
      get title() {
        return t('Type hints and docstring');
      },
      get text() {
        return t("The type hints say what each input and output holds, which picks the widgets a dagboard offers for them. The docstring is the brick's help, wherever it's listed.");
      },
      editions: ['studio'],
    },
    {
      anchor: 'monaco-editor',
      get title() {
        return t('Types and help');
      },
      get text() {
        return t("Python's type hints, or R's @param and @return tags, say what each input and output holds, which picks the widgets a dagboard offers for them. The docstring, or R's roxygen title and description, is the brick's help, wherever it's listed.");
      },
      editions: ['single-user'],
    },
    {
      anchor: 'function-run',
      get title() {
        return t('Run');
      },
      get text() {
        return t('Run calls handle with the values in Inputs, and shows what it returns in Outputs and what it prints in the Console.');
      },
    },
    {
      anchor: 'function-save',
      get title() {
        return t('Save');
      },
      get text() {
        return t('Save keeps the brick, so that dagboards can use it.');
      },
    },
  ],
};

/** The tip that ends the `dagboard-view` set while the assistant can answer. */
const EXPLAIN_DAGBOARD_TIP: Tip = {
  anchor: 'ai-assistant',
  get title() {
    return t('Explain this dagboard');
  },
  get text() {
    return t('The assistant can tell you what this dagboard does and how to use its inputs, from its description, inputs and bricks. Nothing is sent until you click.');
  },
  action: 'explain-dagboard',
};

/**
 * A set's tips for the edition: the shared ones that apply to it, then the ones it adds, then
 * "Explain this dagboard" when `explains`.
 */
export function tipsOf(
  set: TipSetId,
  editionTips: EditionTips | undefined,
  explains: boolean
): Tip[] {
  const applies = ({ editions }: Tip) =>
    editions === undefined ||
    (editionTips !== undefined && editions.includes(editionTips.edition));
  return [
    ...TIPS[set],
    ...(editionTips?.added?.[set] ?? []),
    ...(explains && set === 'dagboard-view' ? [EXPLAIN_DAGBOARD_TIP] : []),
  ].filter(applies);
}
