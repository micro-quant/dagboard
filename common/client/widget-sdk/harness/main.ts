// The harness's page (harness/serve.ts): it reads the package's files, checks its widget.json,
// and frames it with the app's host. The controls give the widget its label, its flags, its slots'
// values in the wire format, its settings, the light or dark theme, and its box's size; Apply posts
// them. As in the app, an update becomes the widget's outputs, which the host gives it back, and the
// log shows everything the widget posts.
import { formatProblems } from '@microquant/contracts/json-schema';
import { manifestProblems, type ManifestSlot, type WidgetManifest } from '@microquant/contracts/widgets';
import { FRAME_FILE } from '../src/frame-document.ts';
import { createFrameHost, type FrameHost } from '../src/host.ts';
import type { FrameProps, JsonValue, WireValue } from '../src/protocol.ts';
import { DARK_THEME, LIGHT_THEME } from '../src/theme.ts';
import { wire } from '../src/values.ts';

const PACKAGE = '/package/';
const byId = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const frame = byId<HTMLDivElement>('frame');
const controls = byId<HTMLFormElement>('controls');
const log = byId<HTMLDivElement>('log');

let host: FrameHost | undefined;
let manifest: WidgetManifest | undefined;

// The values given to the controls drawn before, by each control's name and label. Reload draws the
// controls from the widget.json it read, so a slot or setting added without a new version gets a
// control and a removed one loses its, and a control of the same name and label keeps its value
let given = new Map<string, string | boolean>();
const givenKey = (name: string, label: string) => `${name}\n${label}`;

const write = (line: string) => {
  log.textContent = `${new Date().toISOString().slice(11, 23)} ${line}\n${log.textContent ?? ''}`;
};

/** A slot's value to start from: its default or fixture, as a scalar in the wire format, else none. */
function initial(slot: ManifestSlot): WireValue {
  const value = slot.defaultValue ?? slot.fixtureValue;
  if (slot.container === 'scalar') {
    if (typeof value === 'string') return wire.str(value);
    if (typeof value === 'boolean') return wire.bool(value);
    if (typeof value === 'number') return slot.type === 'int' ? wire.int(value) : wire.float(value);
  }
  return wire.none();
}

function field(name: string, label: string, element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  element.name = name;
  const before = given.get(givenKey(name, label));
  if (element instanceof HTMLInputElement && element.type === 'checkbox') {
    if (typeof before === 'boolean') element.checked = before;
  } else if (typeof before === 'string') {
    element.value = before;
  }
  const wrapper = document.createElement('label');
  wrapper.textContent = label;
  wrapper.append(element);
  controls.append(wrapper);
}

function input(name: string, label: string, type: string, value: string | boolean) {
  const element = document.createElement('input');
  element.type = type;
  if (typeof value === 'boolean') element.checked = value;
  else element.value = value;
  field(name, label, element);
}

function json(name: string, label: string, value: unknown) {
  const element = document.createElement('textarea');
  element.value = JSON.stringify(value);
  field(name, label, element);
}

function drawControls(m: WidgetManifest) {
  given = new Map(
    [...controls.querySelectorAll('label')].flatMap((wrapper) => {
      const element = wrapper.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
      const label = wrapper.firstChild?.textContent;
      if (!element || label == null) return [];
      return [[givenKey(element.name, label), element instanceof HTMLInputElement && element.type === 'checkbox' ? element.checked : element.value] as const];
    }),
  );
  controls.replaceChildren();
  input('label', 'Label', 'text', m.widget.subType);
  input('disabled', 'Disabled', 'checkbox', false);
  input('required', 'Required', 'checkbox', false);
  const scheme = document.createElement('select');
  scheme.add(new Option('Light', 'light'));
  scheme.add(new Option('Dark', 'dark'));
  field('scheme', 'Theme', scheme);
  input('width', 'Width (px)', 'number', '320');
  if (m.widget.kind === 'visualization') input('height', 'Height (px)', 'number', '240');
  m.widget.inputs.forEach((slot) => json(`input:${slot.name}`, `Input "${slot.name}" (${slot.type} ${slot.container})`, initial(slot)));
  m.widget.outputs.forEach((slot) => json(`output:${slot.name}`, `Output "${slot.name}" (${slot.type} ${slot.container})`, initial(slot)));
  const settings = Object.fromEntries(m.widget.settings.map((s) => [s.name, (s.value ?? s.defaultValue ?? null) as JsonValue]));
  json('settings', 'Settings', keptSettings(settings));
}

// The settings given before, for the settings the package still has, and the defaults of the others
function keptSettings(defaults: Record<string, JsonValue>): Record<string, JsonValue> {
  const key = givenKey('settings', 'Settings');
  const before = given.get(key);
  given.delete(key);
  try {
    const old: unknown = typeof before === 'string' ? JSON.parse(before) : undefined;
    if (typeof old === 'object' && old !== null && !Array.isArray(old)) {
      return Object.fromEntries(Object.entries(defaults).map(([name, value]) => [name, Object.hasOwn(old, name) ? (old as Record<string, JsonValue>)[name]! : value]));
    }
  } catch {
    // Settings that weren't JSON start again from the defaults
  }
  return defaults;
}

const control = (name: string) => controls.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;

function parsed<T>(name: string): T {
  return JSON.parse(control(name)?.value ?? 'null') as T;
}

function props(m: WidgetManifest): FrameProps {
  const slots = (prefix: string, list: ManifestSlot[]) => Object.fromEntries(list.map((slot) => [slot.name, parsed<WireValue>(`${prefix}:${slot.name}`)]));
  return {
    label: control('label')?.value ?? '',
    disabled: (control('disabled') as HTMLInputElement).checked,
    required: (control('required') as HTMLInputElement).checked,
    settings: parsed<Record<string, JsonValue>>('settings'),
    inputs: slots('input', m.widget.inputs),
    outputs: slots('output', m.widget.outputs),
  };
}

function apply() {
  if (!host || !manifest) return;
  try {
    const dark = control('scheme')?.value === 'dark';
    document.body.classList.toggle('dark', dark);
    const width = Number(control('width')?.value);
    frame.style.width = `${width}px`;
    if (manifest.widget.kind === 'visualization') frame.style.height = `${Number(control('height')?.value)}px`;
    host.setTheme(dark ? DARK_THEME : LIGHT_THEME);
    host.setSize({ width, height: frame.clientHeight });
    host.setProps(props(manifest));
  } catch (err) {
    write(`Not applied: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function text(path: string): Promise<string> {
  const response = await fetch(`${PACKAGE}${path}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.text();
}

async function load() {
  host?.dispose();
  host = undefined;
  const problems = byId<HTMLDivElement>('problems');
  problems.textContent = '';
  try {
    const value: unknown = JSON.parse(await text('widget.json'));
    const found = formatProblems(manifestProblems(value));
    if (found.length > 0) {
      problems.textContent = `widget.json isn't valid:\n${found.join('\n')}`;
      return;
    }
    const m = value as WidgetManifest;
    const [script, stylesheet] = await Promise.all([text(m.script), m.stylesheet === undefined ? undefined : text(m.stylesheet)]);
    drawControls(m);
    manifest = m;
    byId('title').textContent = `${m.widget.subType}: ${m.name} ${m.version} (${m.widget.kind})`;
    frame.style.height = m.widget.kind === 'input' ? '36px' : `${Number(control('height')?.value ?? 240)}px`;
    host = createFrameHost(frame, {
      src: `/${FRAME_FILE}`,
      title: m.widget.subType,
      script,
      stylesheet,
      onUpdate: (outputs) => {
        write(`update ${JSON.stringify(outputs)}`);
        // As in the app, the widget's outputs come back to it as its values
        for (const [name, value] of Object.entries(outputs)) {
          const element = control(`output:${name}`);
          if (element) element.value = JSON.stringify(value);
          else write(`The widget has no output named ${JSON.stringify(name)}, which the app refuses`);
        }
        apply();
      },
      onHeight: (height) => {
        write(`height ${height}`);
        if (m.widget.kind === 'input') frame.style.height = `${height}px`;
      },
      onStop: (reason) => write(`stopped: ${reason}`),
    });
    apply();
    write(`framed ${m.name} ${m.version}`);
  } catch (err) {
    problems.textContent = err instanceof Error ? err.message : String(err);
  }
}

byId('apply').addEventListener('click', apply);
byId('reload').addEventListener('click', () => void load());
new ResizeObserver(() => host?.setSize({ width: frame.clientWidth, height: frame.clientHeight })).observe(frame);
void load();
