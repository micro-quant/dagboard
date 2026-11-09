// The outside widget packages the workspace keeps: each one the user installed, with its
// pin, its name, version and SHA-256, and the package file itself, so that a dagboard that uses it
// loads offline and never calls a source again. The store keeps each in its own object, a
// google.protobuf.Struct since no proto describes it, as it keeps where imported dagboards came
// from (sources.ts):
//
//   widget/<name>   {"name", "version", "sha256", "size", "source", "installed", "own": true, "file": "<the package file, in base64>",
//                    "ref": "npm:<name>@<version>", "registry", "provenance": {"repository", "commit", "workflow"}}
//
// A package from a source also keeps its reference there, the registry it came from, and the repo
// and commit its provenance names.
//
// A package is checked against its pin as it's installed, and each time it's read: one whose file
// changed is listed with why, and isn't framed. A package's widget may not take a type that a
// built-in widget or another package's widget has, so the registry never has two of a type.
//
// The workspace's own widgets, which the assistant writes, are kept the same way, `own`,
// from their drafts (created.ts): one of a type made before is changed in place, with its name and
// a new version. The workspace's repo keeps their files rather than their package (repo.ts).

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import { base64Decode, base64Encode } from '@bufbuild/protobuf/wire';
import { installedWidgetEntry, widgetCatalog, type Widget } from '@microquant/contracts/ai';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  checkPackageFile, readPackageFile, WidgetPackageError, writePackageFile, type CreateWidgetResponse, type InstalledWidget, type PackageFile,
  type PackageProvenance, type WidgetDraft, type WidgetPin, type WidgetRecord,
} from '@microquant/contracts/widget-packages';
import { ownWidgetFolder } from '../bundles/repo.ts';
import { isObject } from '../json.ts';
import type { ObjectKey, ObjectStore } from '../store/object-store.ts';
import { draftPackage, draftProblems, FIRST_VERSION, nextVersion, ownName } from './created.ts';

/** The type of the objects the packages are kept in. */
export const WIDGET_TYPE = 'google.protobuf.Struct';

/** What the ids of the objects the packages are kept in start with. */
export const WIDGET_PREFIX = 'widget/';

/** The object a package is kept in, by the package's name. */
export const widgetKey = (name: string): ObjectKey => ({ type: WIDGET_TYPE, id: `${WIDGET_PREFIX}${name}` });

/** What a package from a source is checked against, its name and version, and kept with: its reference there, registry and provenance. */
type PackageFrom = Pick<WidgetPin, 'name' | 'version'> & Pick<WidgetRecord, 'ref' | 'registry' | 'provenance'>;

/** A package as the store keeps it: its record, and its file. */
interface StoredWidget {
  record: WidgetRecord;
  file: Uint8Array;
}

interface InstalledWidgetsOptions {
  store: ObjectStore;
  /** The clock for when a package is installed. */
  now?: () => Date;
}

export class InstalledWidgets {
  private readonly store: ObjectStore;
  private readonly now: () => Date;
  // The creates, installs and removes, one at a time: each reads the packages, checks them and
  // writes, so two at once would both read the packages as they were, and both take a version, a
  // name or a widget's type
  private queue: Promise<unknown> = Promise.resolve();

  constructor({ store, now = () => new Date() }: InstalledWidgetsOptions) {
    this.store = store;
    this.now = now;
  }

  /** The installed packages, by name, each checked against its pin. */
  async list(): Promise<InstalledWidget[]> {
    const stored = await this.stored();
    return Promise.all(stored.map(listed));
  }

  /** The packages as the store keeps them, by name, unchecked. */
  async stored(): Promise<StoredWidget[]> {
    const records = await this.store.list(WIDGET_TYPE, `^${WIDGET_PREFIX}`);
    return records
      .filter(({ id }) => id.startsWith(WIDGET_PREFIX))
      .map(({ id, object }) => storedWidget(object, id))
      .sort((a, b) => compare(a.record.name, b.record.name));
  }

  /** The catalogue's entries for the installed packages that pass their check, each saying whether it's the workspace's own. */
  async catalogEntries(): Promise<Widget[]> {
    return (await this.list()).flatMap(({ record, pkg }) => (pkg === undefined ? [] : [installedWidgetEntry(pkg.manifest, record.own === true)]));
  }

  /** The package installed whose widget has the type `type`, checked. Throws NOT_FOUND when none has. */
  async get(type: string): Promise<InstalledWidget> {
    const found = (await this.list()).find(({ pkg }) => pkg?.manifest.widget.subType === type);
    if (found === undefined) {
      throw new RpcError(Code.NOT_FOUND, `no installed widget has the type ${JSON.stringify(type)}: widget_catalog lists them`);
    }
    return found;
  }

  /** Every way `draft` can't be made into the workspace's own widget, empty when it can. */
  async problems(draft: WidgetDraft): Promise<string[]> {
    const problems = await draftProblems(draft);
    const other = await this.typeOwner(draft.type);
    if (other !== undefined) {
      problems.push(`type: ${other}: give the widget another type`);
    }
    return problems;
  }

  /**
   * Makes `draft` into the workspace's own widget and installs it: a new package, or, for the
   * type of an own widget made before, that package with its version raised. Throws
   * INVALID_ARGUMENT, with every problem, for a draft that can't be made, and ALREADY_EXISTS for the
   * type of a built-in widget or of a package from outside.
   */
  create(draft: WidgetDraft): Promise<CreateWidgetResponse> {
    return this.serially(() => this.createNow(draft));
  }

  private async createNow(draft: WidgetDraft): Promise<CreateWidgetResponse> {
    const problems = await draftProblems(draft);
    if (problems.length > 0) {
      throw new RpcError(Code.INVALID_ARGUMENT, `the widget can't be made: ${problems.join('; ')}`);
    }
    const other = await this.typeOwner(draft.type);
    if (other !== undefined) {
      throw new RpcError(Code.ALREADY_EXISTS, `the widget can't be made: ${other}: give it another type`);
    }
    const stored = await this.stored();
    const before = (await Promise.all(stored.map(listed))).find(({ record, pkg }) => record.own === true && pkg?.manifest.widget.subType === draft.type);
    const name = before?.record.name ?? ownName(draft.type, new Set(stored.map(({ record }) => record.name)));
    const version = before === undefined ? FIRST_VERSION : nextVersion(before.record.version);
    const file = await writePackageFile(draftPackage(draft, { name, version }));
    const read = await readFile(file);
    const record: WidgetRecord = {
      ...read.pin, size: read.size, source: ownWidgetFolder(draft.type), installed: this.now().toISOString(), own: true,
    };
    const key = widgetKey(name);
    await this.store.save({ type: key.type, id: key.id, object: widgetObject({ record, file }) });
    return { widget: { record, pkg: read.pkg }, changed: before !== undefined };
  }

  // Why no own widget may take the type: a built-in widget's, or a package's from outside, which
  // checks it passes or not; undefined when it's free, or an own widget's
  private async typeOwner(type: string): Promise<string | undefined> {
    if (widgetCatalog.some((widget) => widget.subType === type)) {
      return `${JSON.stringify(type)} is a built-in widget's type`;
    }
    const other = (await this.list()).find(({ record, pkg }) => record.own !== true && pkg?.manifest.widget.subType === type);
    return other === undefined ? undefined : `${JSON.stringify(type)} is the type of ${other.record.name}, installed from ${other.record.source}`;
  }

  /**
   * Installs a package file from `source`, the package at the source it was downloaded from, such
   * as `registry.npmjs.org/@acme/candlestick`, and answers with it as listed. The user never picks
   * the file. A package of a name already installed replaces it, at whatever version. The
   * record keeps the reference, registry and provenance `from` has. Throws as check() does.
   */
  install(file: Uint8Array, source: string, from?: PackageFrom): Promise<InstalledWidget> {
    return this.serially(() => this.installNow(file, source, from));
  }

  private async installNow(file: Uint8Array, source: string, from?: PackageFrom): Promise<InstalledWidget> {
    const read = await this.check(file, source, from);
    const { ref, registry, provenance } = from ?? {};
    const record: WidgetRecord = {
      ...read.pin, size: read.size, source: source.trim(), installed: this.now().toISOString(),
      ...(ref !== undefined && { ref }), ...(registry !== undefined && { registry }), ...(provenance !== undefined && { provenance: provenanceOf(provenance) }),
    };
    const key = widgetKey(read.pin.name);
    await this.store.save({ type: key.type, id: key.id, object: widgetObject({ record, file }) });
    return { record, pkg: read.pkg };
  }

  /**
   * The package a file from `source` holds, checked as install() checks it, without installing it,
   * so the user can see its code first. Throws INVALID_ARGUMENT for a file that isn't a
   * valid package, or isn't the name and version `from` names, FAILED_PRECONDITION for one of a
   * newer format, and ALREADY_EXISTS for one whose widget's type a built-in widget or another
   * installed package has.
   */
  async check(file: Uint8Array, source: string, from?: Pick<PackageFrom, 'name' | 'version'>): Promise<PackageFile> {
    if (source.trim() === '') {
      throw new RpcError(Code.INVALID_ARGUMENT, 'source must name where the package came from');
    }
    const read = await readFile(file);
    const { name } = read.pin;
    if (from !== undefined && (name !== from.name || read.pin.version !== from.version)) {
      throw new RpcError(
        Code.INVALID_ARGUMENT,
        `${source} holds ${name} ${read.pin.version}, whose widget.json doesn't name the package ${from.name} ${from.version}`,
      );
    }
    const { subType } = read.pkg.manifest.widget;
    if (widgetCatalog.some((widget) => widget.subType === subType)) {
      throw new RpcError(Code.ALREADY_EXISTS, `${name} can't be installed: its widget's type, ${subType}, is a built-in widget's`);
    }
    for (const other of await this.list()) {
      if (other.record.name !== name && other.pkg?.manifest.widget.subType === subType) {
        throw new RpcError(Code.ALREADY_EXISTS, `${name} can't be installed: its widget's type, ${subType}, is ${other.record.name}'s, which is installed`);
      }
    }
    return read;
  }

  /** Removes the package `name`. Throws NOT_FOUND when it isn't installed. */
  remove(name: string): Promise<void> {
    return this.serially(async () => {
      const key = widgetKey(name);
      try {
        await this.store.delete(key.type, key.id);
      } catch (err) {
        throw err instanceof RpcError && err.code === Code.NOT_FOUND
          ? new RpcError(Code.NOT_FOUND, `${name} isn't installed`)
          : err;
      }
    });
  }

  private serially<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }
}

/** The object a package is kept in, a google.protobuf.Struct in the gateway's JSON. */
export function widgetObject({ record, file }: StoredWidget): JsonObject {
  const { name, version, sha256, size, source, installed, own, ref, registry, provenance } = record;
  return {
    '@type': WIDGET_TYPE, name, version, sha256, size, source, installed, ...(own === true && { own }),
    ...(ref !== undefined && { ref }), ...(registry !== undefined && { registry }),
    ...(provenance !== undefined && { provenance: { ...provenanceOf(provenance) } }),
    file: base64Encode(file),
  };
}

/** A package as its object holds it. Throws INVALID_ARGUMENT, naming `where`, for an object that doesn't hold one. */
export function storedWidget(object: JsonValue | null, where: string): StoredWidget {
  const fields = isObject(object) ? object : {};
  const { name, version, sha256, size, source, installed, own, file, ref, registry, provenance } = fields;
  if (typeof name !== 'string' || typeof version !== 'string' || typeof sha256 !== 'string' || typeof size !== 'number'
    || typeof source !== 'string' || typeof installed !== 'string' || typeof file !== 'string') {
    throw new RpcError(Code.INVALID_ARGUMENT, `${where} must hold {"name", "version", "sha256", "size", "source", "installed", "file"}`);
  }
  if ((ref !== undefined && typeof ref !== 'string') || (registry !== undefined && typeof registry !== 'string')
    || (provenance !== undefined && !isProvenance(provenance))) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${where}'s "ref" and "registry" must be strings, and its "provenance" {"repository", "commit", "workflow"}`);
  }
  return {
    record: {
      name, version, sha256, size, source, installed, ...(own === true && { own }),
      ...(ref !== undefined && { ref }), ...(registry !== undefined && { registry }), ...(provenance !== undefined && { provenance: provenanceOf(provenance) }),
    },
    file: base64Decode(file),
  };
}

// A provenance's fields, and nothing else
const provenanceOf = ({ repository, commit, workflow }: PackageProvenance): PackageProvenance => ({ repository, commit, ...(workflow !== undefined && { workflow }) });

const isProvenance = (json: JsonValue): json is JsonObject & PackageProvenance =>
  isObject(json) && typeof json.repository === 'string' && typeof json.commit === 'string' && (json.workflow === undefined || typeof json.workflow === 'string');

/** A stored package, as listed: checked against its pin, or with why it fails the check. */
export async function listed({ record, file }: StoredWidget): Promise<InstalledWidget> {
  try {
    return { record, pkg: (await checkPackageFile(file, record)).pkg };
  } catch (err) {
    if (err instanceof WidgetPackageError) {
      return { record, problem: err.message };
    }
    throw err;
  }
}

// A package file, read, with a WidgetPackageError as the RpcError that says why
async function readFile(file: Uint8Array): Promise<PackageFile> {
  try {
    return await readPackageFile(file);
  } catch (err) {
    if (err instanceof WidgetPackageError) {
      throw new RpcError(err.reason === 'newer' ? Code.FAILED_PRECONDITION : Code.INVALID_ARGUMENT, err.message);
    }
    throw err;
  }
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
