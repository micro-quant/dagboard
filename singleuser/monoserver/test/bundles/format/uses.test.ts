// What a dagboard uses: the bricks its function nodes name, and its widgets' types in every panel.

import { create, fromJson } from '@bufbuild/protobuf';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { describe, expect, it } from 'vitest';
import { bricksOf, widgetTypesOf } from '../../../src/bundles/format/uses.ts';

describe('bricksOf', () => {
  it('lists each brick the function nodes name once', () => {
    const dagboard = fromJson(DagboardSchema, {
      dag: { nodes: { '1': { function: { functionId: '_private/up' } }, '2': { function: { functionId: '_private/up' } }, '3': { widget: {} } } },
    });
    expect(bricksOf(dagboard)).toEqual(['_private/up']);
    expect(bricksOf(create(DagboardSchema))).toEqual([]);
  });
});

describe('widgetTypesOf', () => {
  it('lists the widgets\' types in the dagboard\'s, tabs\', output panels\' and modals\' panels, once each', () => {
    const input = (type: string) => ({ inputWidgets: [{ widget: { widgetSubtype: type } }] });
    const dagboard = fromJson(DagboardSchema, {
      inputPanel: input('Slider'),
      tabs: [{
        inputPanel: input('Text Input'),
        outputPanels: [{ inputPanel: input('Slider'), visualizationWidgets: [{ widget: { widgetSubtype: 'Line Chart' }, inputPanel: input('Dropdown') }, { widget: {} }] }],
      }],
      modals: [{ visualizationWidgets: [{ widget: { widgetSubtype: 'Table' } }] }],
    });
    expect(widgetTypesOf(dagboard).sort()).toEqual(['Dropdown', 'Line Chart', 'Slider', 'Table', 'Text Input']);
  });
});
