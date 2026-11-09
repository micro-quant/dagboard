// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import de from '@microquant/model/core/i18n/catalogs/de.json';
import {
  addLanguage,
  chooseLocale,
  ENGLISH,
} from '@microquant/model/core/i18n/locale';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FormInputWidgetProps } from './config.ts';
import FormWidget from './widget.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const FIELDS = JSON.stringify([
  { name: 'name', label: 'Name', type: 'string', required: true },
  { name: 'code', type: 'string', pattern: '^[A-Z]{3}$' },
  { name: 'amount', type: 'number', min: 0 },
  { name: 'count', type: 'int' },
  { name: 'active', type: 'boolean' },
  { name: 'day', type: 'date' },
  { name: 'at', type: 'datetime' },
  { name: 'side', type: 'select', options: ['Buy', 'Sell'] },
  { name: 'tags', type: 'multiselect', options: ['a', 'b'] },
  { name: 'notes', type: 'textarea', section: 'More' },
]);

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  // Its days in British formats, DD/MM/YYYY
  await chooseLocale({ ...ENGLISH, formats: 'en-GB' });
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await chooseLocale(ENGLISH);
});

type Settings = FormInputWidgetProps['settings'];
const SETTINGS: Settings = {
  Fields: FIELDS,
  Live: false,
  Columns: '1',
  'Submit Label': 'Submit',
  CSS: '',
};

interface Drawn {
  /** The records the form sent, each as its one-row table. */
  sent: TableType[];
  /** Draws it again with other inputs or settings, as the dagboard does. */
  redraw: (next: { record?: TableType; value?: TableType; settings?: Partial<Settings> }) => void;
}

/** Draws the form as an input panel does, keeping the value it sends as its own. */
function draw({
  settings = {},
  record = [],
  value = [],
  disabled = false,
}: {
  settings?: Partial<Settings>;
  record?: TableType;
  value?: TableType;
  disabled?: boolean;
} = {}): Drawn {
  const sent: TableType[] = [];
  let set: (next: { record: TableType; value: TableType; settings: Settings }) => void;
  function Panel() {
    const [state, setState] = useState({
      record,
      value,
      settings: { ...SETTINGS, ...settings },
    });
    set = setState;
    return (
      <FormWidget
        label="Order"
        disabled={disabled}
        required={false}
        settings={state.settings}
        inputs={{ Record: state.record }}
        outputs={{ '': state.value }}
        onWidgetUpdate={(outputs) => {
          sent.push(outputs['']);
          setState((prev) => ({ ...prev, value: outputs[''] }));
        }}
      />
    );
  }
  act(() =>
    root.render(
      <MantineProvider>
        <MantineEmotionProvider>
          <Panel />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  let current = { record, value, settings: { ...SETTINGS, ...settings } };
  return {
    sent,
    redraw: (next) => {
      current = {
        record: next.record ?? current.record,
        value: next.value ?? current.value,
        settings: { ...current.settings, ...next.settings },
      };
      act(() => set(current));
    },
  };
}

const input = (field: string, selector = 'input') =>
  container.querySelector<HTMLInputElement>(
    `[data-field="${field}"] ${selector}`
  )!;
const text = () => container.textContent ?? '';
const button = (label: string) =>
  [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label
  )!;

/** Types into a field's input as the user would, so React sees the change. */
function type(field: string, value: string, selector = 'input') {
  const element = input(field, selector);
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(
      element,
      value
    );
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function click(element: HTMLElement) {
  act(() => element.click());
}

/** A sent record's values by column, without their types. */
const values = (table: TableType | undefined) =>
  Object.fromEntries((table ?? []).map(({ name, values }) => [name, values[0]]));

describe('the Form', () => {
  it('shows a control for each field, in its sections, under its label', () => {
    draw();
    expect(text()).toContain('Order');
    for (const field of [
      'name',
      'code',
      'amount',
      'count',
      'day',
      'at',
      'side',
      'tags',
    ]) {
      expect(input(field), field).not.toBeNull();
    }
    expect(input('active', 'input[type="checkbox"]')).not.toBeNull();
    expect(input('notes', 'textarea')).not.toBeNull();
    expect(text()).toContain('More');
    expect(text()).toContain('Name');
  });

  it("names a yes/no field's switch by its label, as a screen reader reads it", () => {
    draw();
    const toggle = input('active', 'input[type="checkbox"]')!;
    // The switch's own label, around its track, is empty: the name is the field's label's
    const name = [...toggle.labels!].map((label) => label.textContent).join(' ');
    expect(name.trim()).toBe('active');
  });

  it("ties a required yes/no field's error to its switch", () => {
    draw({
      settings: {
        Fields: JSON.stringify([
          { name: 'agree', label: 'I agree', type: 'boolean', required: true },
        ]),
      },
    });
    const toggle = input('agree', 'input[type="checkbox"]');
    expect(toggle.hasAttribute('aria-describedby')).toBe(false);

    click(button('Submit'));
    const error = document.getElementById(
      toggle.getAttribute('aria-describedby') ?? ''
    );
    expect(error?.textContent).toBe('This field is required');
    expect(toggle.getAttribute('aria-invalid')).toBe('true');

    click(toggle);
    expect(toggle.hasAttribute('aria-describedby')).toBe(false);
    expect(toggle.hasAttribute('aria-invalid')).toBe(false);
  });

  it('sends the record on Submit, not as the user types', () => {
    const { sent } = draw();
    type('name', 'Alice');
    type('code', 'ABC');
    type('amount', '12.5');
    type('count', '3');
    click(input('active', 'input[type="checkbox"]'));
    type('notes', 'Rush', 'textarea');
    expect(sent).toEqual([]);

    click(button('Submit'));
    expect(sent).toHaveLength(1);
    expect(values(sent[0])).toEqual({
      name: 'Alice',
      code: 'ABC',
      amount: 12.5,
      count: 3,
      active: true,
      day: null,
      at: null,
      side: null,
      tags: '[]',
      notes: 'Rush',
    });
    expect(sent[0]!.map(({ name, type }) => [name, type])).toEqual([
      ['name', 'str'],
      ['code', 'str'],
      ['amount', 'float'],
      ['count', 'int'],
      ['active', 'bool'],
      ['day', 'date'],
      ['at', 'datetime'],
      ['side', 'str'],
      ['tags', 'str'],
      ['notes', 'str'],
    ]);
  });

  it('shows required and pattern errors inline, and sends nothing until they are fixed', () => {
    const { sent } = draw();
    type('code', 'abc');
    // a field shows its error once it's changed
    expect(text()).toContain('Must match ^[A-Z]{3}$');
    expect(text()).not.toContain('This field is required');

    click(button('Submit'));
    expect(sent).toEqual([]);
    expect(text()).toContain('This field is required');
    expect(input('name').getAttribute('aria-invalid')).toBe('true');

    type('name', 'Bob');
    type('code', 'XYZ');
    type('amount', '-1');
    expect(text()).toContain('Must be at least 0');
    type('amount', '1');
    expect(text()).not.toMatch(/required|Must/);
    click(button('Submit'));
    expect(values(sent[0])).toMatchObject({ name: 'Bob', code: 'XYZ', amount: 1 });
  });

  it('sends the record as it changes when Live, once valid, and has no Submit', async () => {
    vi.useFakeTimers();
    const { sent } = draw({ settings: { Live: true } });
    expect(button('Submit')).toBeUndefined();
    type('code', 'AB');
    await act(async () => vi.advanceTimersByTime(1_000));
    // not valid yet: the name is required and the code has three letters
    expect(sent).toEqual([]);

    type('name', 'Carol');
    type('code', 'ABC');
    expect(sent).toEqual([]);
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(sent).toHaveLength(1);
    expect(values(sent[0])).toMatchObject({ name: 'Carol', code: 'ABC' });
  });

  it("starts from the dagboard's default values, and Reset puts them back", () => {
    const value: TableType = [
      { name: 'name', type: 'str', values: ['Dana'] },
      { name: 'amount', type: 'float', values: [7] },
      { name: 'active', type: 'bool', values: [true] },
      { name: 'day', type: 'date', values: [new Date('2025-03-14T00:00:00Z')] },
      { name: 'side', type: 'str', values: ['Sell'] },
    ];
    const { sent } = draw({ value });
    expect(input('name').value).toBe('Dana');
    expect(input('amount').value).toBe('7');
    expect(input('active', 'input[type="checkbox"]').checked).toBe(true);
    expect(input('day').value).toBe('14/03/2025');
    expect(input('side').value).toBe('Sell');
    expect(button('Reset').disabled).toBe(true);

    type('name', 'Eve');
    expect(button('Reset').disabled).toBe(false);
    click(button('Reset'));
    expect(input('name').value).toBe('Dana');
    expect(sent).toEqual([]);
  });

  it('takes its value anew when the dagboard gives it another, but not when it is the one it sent', () => {
    const { sent, redraw } = draw();
    type('name', 'Frank');
    click(button('Submit'));
    expect(sent).toHaveLength(1);
    expect(input('name').value).toBe('Frank');

    redraw({ value: [{ name: 'name', type: 'str', values: ['Grace'] }] });
    expect(input('name').value).toBe('Grace');
  });

  it("adds a connected record's columns as fields, filled with its values, and fills them again with a new one", () => {
    const record: TableType = [
      { name: 'symbol', type: 'str', isIndex: true, values: ['AAA'] },
      { name: 'name', type: 'str', values: ['Heidi'] },
      { name: 'price', type: 'float', values: [101.5] },
    ];
    const { sent, redraw } = draw({ record });
    // a listed field keeps its place, and the record's others follow
    expect(input('name').value).toBe('Heidi');
    expect(input('price').value).toBe('101.5');
    expect(input('symbol').value).toBe('AAA');
    // the index names the record, so it isn't edited
    expect(input('symbol').disabled).toBe(true);

    redraw({
      record: [
        { name: 'symbol', type: 'str', isIndex: true, values: ['BBB'] },
        { name: 'name', type: 'str', values: ['Ivan'] },
        { name: 'price', type: 'float', values: [99] },
      ],
    });
    expect(input('name').value).toBe('Ivan');
    expect(input('symbol').value).toBe('BBB');

    type('code', 'QRS');
    click(button('Submit'));
    const table = sent[0]!;
    expect(table.find(({ name }) => name === 'symbol')).toEqual({
      name: 'symbol',
      type: 'str',
      isIndex: true,
      values: ['BBB'],
    });
    expect(values(table)).toMatchObject({ name: 'Ivan', code: 'QRS', price: 99 });
  });

  it('takes its fields from a JSON Schema', () => {
    draw({
      settings: {
        Fields: JSON.stringify({
          type: 'object',
          properties: {
            title: { type: 'string', title: 'Title' },
            qty: { type: 'integer', minimum: 1 },
          },
          required: ['title'],
        }),
      },
    });
    expect(input('title')).not.toBeNull();
    expect(input('qty')).not.toBeNull();
    expect(text()).toContain('Title');
  });

  it("says when its Fields setting isn't valid, or when it has no fields", () => {
    draw({ settings: { Fields: '[{"name": "x", "type": "money"}]' } });
    expect(text()).toContain('Fields at /0/type');
    draw({ settings: { Fields: '[]' } });
    expect(text()).toContain('No fields yet');
    expect(button('Submit').disabled).toBe(true);
  });

  it('lays its fields out in one or two columns', () => {
    draw();
    expect(container.innerHTML).toContain('--sg-cols:1;');
    expect(container.innerHTML).not.toContain('--sg-cols:2;');
    draw({ settings: { Columns: '2' } });
    expect(container.innerHTML).toContain('--sg-cols:2;');
  });

  it('is disabled while its dagboard is in layout mode or loading', () => {
    draw({ disabled: true });
    expect(input('name').disabled).toBe(true);
    expect(button('Submit').disabled).toBe(true);
  });

  it("speaks the app's language, its messages and its Submit too", async () => {
    addLanguage('de', async () => ({ catalog: de }));
    await chooseLocale({ ...ENGLISH, language: 'de' });
    const { redraw } = draw();
    type('code', 'abc');
    type('amount', '-1');
    // the setting's default, Submit, reads translated
    click(button('Senden'));
    expect(text()).toContain('Dieses Feld ist erforderlich');
    expect(text()).toContain('Muss ^[A-Z]{3}$ entsprechen');
    expect(text()).toContain('Muss mindestens 0 sein');
    expect(text()).not.toMatch(/required|Must/);
    // a label of the user's own stays as typed
    redraw({ settings: { 'Submit Label': 'Place order' } });
    expect(button('Place order')).toBeDefined();
  });
});
