// The workspace's own widgets: Input and Viz Bricks whose code the assistant writes, which
// the monoserver makes into widget packages. A draft (@microquant/contracts/widget-packages'
// WidgetDraft) is a widget's parts with its script and stylesheet: this gives it the rest of its
// widget.json, and finds every way it can't be made, as validate_widget reports them. Its script is
// parsed, as one classic script with no imports, and never run, since no script runs outside its
// frame. acorn, which parses it, loads on the first check, so the worker's first load stays within
// its budget. The workspace's repo keeps an own widget's files as they are, in its type's
// folder (repo.ts), and the package installed is their cache.

import { formatProblems } from '@microquant/contracts/json-schema';
import { MAX_SCRIPT_BYTES, type WidgetDraft } from '@microquant/contracts/widget-packages';
import { MANIFEST_VERSION, manifestProblems, type ManifestSetting, type ManifestWidget, type WidgetManifest, type WidgetPackage } from '@microquant/contracts/widgets';
import { messageOf } from '../errors.ts';

/** The scope of an own widget's package name, such as `@workspace/candlestick-chart`. */
const OWN_SCOPE = '@workspace';

/** An own widget's licence: the user's code, which grants none. */
const OWN_LICENSE = 'UNLICENSED';

/** An own widget's repository: the app it was made in, since its files are the workspace's. */
const OWN_REPOSITORY = 'https://dagboard.ai';

/** The first version of an own widget, which each change raises. */
export const FIRST_VERSION = '1.0.0';

/** The files of an own widget's package. */
const OWN_SCRIPT = 'widget.js';
const OWN_STYLESHEET = 'widget.css';

/** A visualization's size when the draft gives none. */
const DEFAULT_LAYOUT = { w: 6, h: 4 };

// An icon for each kind, from those the app's icon subset has
const ICONS: Record<ManifestWidget['kind'], string> = { input: 'tabler:forms', visualization: 'tabler:chart-dots-3' };

// The setting whose CSS the SDK applies, as the default widgets have it
const CSS_SETTING = 'CSS';
const cssSetting = (kind: ManifestWidget['kind']): ManifestSetting => ({
  name: CSS_SETTING,
  type: 'css',
  container: 'scalar',
  info: { description: `The CSS overrides to apply to the ${kind === 'input' ? 'Input' : 'Viz'} Brick.` },
});

/**
 * Whether a package is an own widget's, by what the workspace gives one: a name in its scope, and the
 * app's repository. The folder sync, which keeps own widgets as their package files, tells them by it.
 */
export function isOwnManifest({ name, repository }: Pick<WidgetManifest, 'name' | 'repository'>): boolean {
  return name.startsWith(`${OWN_SCOPE}/`) && repository === OWN_REPOSITORY;
}

/** Its package's name and version, which the workspace gives an own widget. */
interface OwnPackage {
  name: string;
  version: string;
}

/**
 * The package of a draft: its widget.json, with the CSS setting the SDK applies when the draft has
 * none, and its script and stylesheet.
 */
export function draftPackage(draft: WidgetDraft, { name, version }: OwnPackage): WidgetPackage {
  const { kind, type, description, inputs, outputs, settings, layout, script, stylesheet } = draft;
  const widget: ManifestWidget = {
    kind,
    subType: type,
    icon: ICONS[kind] ?? ICONS.visualization,
    inputs,
    outputs,
    settings: settings.some((setting) => setting.name === CSS_SETTING) ? settings : [...settings, cssSetting(kind)],
    ...(kind === 'visualization' && { layout: { col: 0, row: 0, ...(layout ?? DEFAULT_LAYOUT) } }),
  };
  const manifest: WidgetManifest = {
    manifestVersion: MANIFEST_VERSION,
    name,
    version,
    license: OWN_LICENSE,
    repository: OWN_REPOSITORY,
    description,
    script: OWN_SCRIPT,
    ...(stylesheet !== undefined && { stylesheet: OWN_STYLESHEET }),
    widget,
  };
  return { manifest, script, ...(stylesheet !== undefined && { stylesheet }) };
}

/** The draft an own widget's package gives back, as get_widget does: without the CSS setting the app added. */
export function packageDraft({ manifest, script, stylesheet }: WidgetPackage): WidgetDraft {
  const { kind, subType, inputs, outputs, settings, layout } = manifest.widget;
  return {
    kind,
    type: subType,
    description: manifest.description ?? '',
    inputs,
    outputs,
    settings: settings.filter((setting) => !(setting.name === CSS_SETTING && setting.type === 'css')),
    ...(layout !== undefined && { layout: { w: layout.w, h: layout.h } }),
    script,
    ...(stylesheet !== undefined && { stylesheet }),
  };
}

/**
 * Every way a draft can't be made, each in a sentence that names its argument, empty when it can:
 * its widget.json's problems, slots or settings of one name, a layout for an input, and its script's
 * size and syntax.
 */
export async function draftProblems(draft: WidgetDraft): Promise<string[]> {
  const problems: string[] = [];
  if (draft.type.trim() !== draft.type || draft.type === '') {
    problems.push('type must be a name, without spaces at its ends');
  }
  if (draft.kind === 'input' && draft.layout !== undefined) {
    problems.push('layout must be null for an input, which takes its content\'s height');
  }
  const pkg = draftPackage(draft, { name: `${OWN_SCOPE}/widget`, version: FIRST_VERSION });
  problems.push(...formatProblems(manifestProblems(pkg.manifest)).map(argumentProblem));
  for (const [list, what] of [[draft.inputs, 'inputs'], [draft.outputs, 'outputs'], [draft.settings, 'settings']] as const) {
    const names = list.map(({ name }) => name);
    for (const name of new Set(names.filter((name, i) => names.indexOf(name) !== i))) {
      problems.push(`${what}: two are named ${JSON.stringify(name)}, and each needs a name of its own`);
    }
  }
  problems.push(...(await scriptProblems(draft.script)));
  return problems;
}

/**
 * Why a script can't run in a widget's frame: one over MAX_SCRIPT_BYTES, one that doesn't parse as
 * a classic script, and one that imports a module, which the frame can't load. It's parsed with
 * acorn, never run.
 */
export async function scriptProblems(script: string): Promise<string[]> {
  const bytes = new TextEncoder().encode(script).length;
  if (bytes > MAX_SCRIPT_BYTES) {
    return [`script: it has ${bytes} bytes, more than the ${MAX_SCRIPT_BYTES} (1 MB) a widget's script may have, libraries included`];
  }
  if (script.trim() === '') {
    return ['script: it must be the widget\'s code, which starts with the SDK\'s connect()'];
  }
  const { parse } = await import('acorn');
  const imports: number[] = [];
  try {
    parse(script, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      locations: true,
      onToken: (token) => {
        if (token.type.keyword === 'import') imports.push(token.loc!.start.line);
      },
    });
  } catch (err) {
    return [`script: it doesn't parse as one classic script: ${messageOf(err)}`];
  }
  return imports.length === 0
    ? []
    : [`script: line ${imports.join(', ')} imports a module with import(), which the frame can't load: bundle what it needs into the script`];
}

/**
 * The name a new own widget of `type` gets: `@workspace/<slug>`, its type in lower case with each
 * run of other characters as `-`, or with `-2`, `-3` and on while another package has the name.
 */
export function ownName(type: string, taken: ReadonlySet<string>): string {
  const slug = type.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 200).replace(/-+$/, '') || 'widget';
  let name = `${OWN_SCOPE}/${slug}`;
  for (let i = 2; taken.has(name); i++) {
    name = `${OWN_SCOPE}/${slug}-${i}`;
  }
  return name;
}

/** The version after `version`: its patch raised, and anything after it dropped, or the first version for one that isn't x.y.z. */
export function nextVersion(version: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return match === null ? FIRST_VERSION : `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

// A problem with a widget.json's path as the draft's argument: `/widget/inputs/0/type: …` as `inputs[0].type: …`
function argumentProblem(problem: string): string {
  return problem.replace(/^\/(?:widget\/)?([^:]*): /, (_, path: string) => {
    const name = path.replace(/^subType\b/, 'type').replace(/\/(\d+)(?=\/|$)/g, '[$1]').replaceAll('/', '.');
    return `${name || 'the widget'}: `;
  });
}
