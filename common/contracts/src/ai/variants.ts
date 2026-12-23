// The variants, read from ai/variants/: changes to the instruction sections and to the operations
// that an engine turns on when its operations behave as a variant says, such as a compute_dag that
// validates the dagboard first. Each variant keeps its changes in one file, so the sections and the
// operations stay as they are for every engine that turns none on, and an engine that doesn't read
// variants, such as one that reads the JSON files directly, gets those. A variant may also add
// operations of its own, which only an engine that turns it on offers, and a guide to them, so an
// engine that turns it off offers what it did before.
import index from '../../ai/index.json' with { type: 'json' };
import computeValidates from '../../ai/variants/compute_validates.json' with { type: 'json' };
import engineFills from '../../ai/variants/engine_fills.json' with { type: 'json' };
import oneFileBuild from '../../ai/variants/one_file_build.json' with { type: 'json' };
import saveByDraft from '../../ai/variants/save_by_draft.json' with { type: 'json' };
import mapGroups from '../../ai/variants/map_groups.json' with { type: 'json' };
import { inOrder } from './in-order.ts';
import type { InstructionSection } from './instructions.ts';
import type { Operation } from './operations.ts';

/**
 * A change to one line of a section, or to a run of lines: the line, exactly, the run's last line
 * when it changes more than one, and the lines in their place, none to drop them.
 */
export interface LineChange {
  replace: string;
  /** The last line of the run that starts at `replace`, exactly, which must follow it once; the line `replace` alone when left out. */
  through?: string;
  with: string[];
}

/**
 * The fields of an operation that a variant gives in place of its own: the model's description, how
 * the engine runs it, and its arguments and result, for a variant that adds one.
 */
export type OperationChange = Partial<Pick<Operation<string>, 'description' | 'implementation' | 'gatewayMethods' | 'inputSchema' | 'outputSchema'>>;

/** A variant: what an engine's operations do that the instructions and the operations say otherwise. */
export interface Variant {
  id: string;
  /** For engine authors, not the model: how the operations behave that turn it on. */
  description: string;
  /** The operations' fields in place of theirs, by operation name. */
  operations: Record<string, OperationChange>;
  /** The changes to the sections' lines, by section id, in order. */
  instructions: Record<string, LineChange[]>;
  /** What it adds: operations of its own, and the guide to them that an engine gives the model beside its instructions. */
  adds?: VariantAdds;
}

/** The operations a variant adds, which only an engine that turns it on offers, and their guide. */
export interface VariantAdds {
  operations: Operation<string>[];
  /** Markdown lines, for the model, on when and how to use the operations. */
  guide: string[];
}

/** Every variant, in the order of ai/index.json. */
export const variants: readonly Variant[] = inOrder<Variant>(index.variants, [computeValidates, engineFills, saveByDraft, mapGroups, oneFileBuild], 'id');

function variantsOf(ids: readonly string[]): Variant[] {
  return ids.map((id) => {
    const variant = variants.find((v) => v.id === id);
    if (!variant) throw new Error(`no variant ${id}: the variants are ${variants.map((v) => v.id).join(', ')}`);
    return variant;
  });
}

/**
 * The section with the variants' changes to its lines, in the order given; the section itself
 * when they change none of it.
 * @throws on a variant there isn't, or a change whose line the section doesn't have once
 */
export function sectionIn<T extends InstructionSection>(section: T, ids: readonly string[]): T {
  const changes = variantsOf(ids).flatMap((variant) => variant.instructions[section.id] ?? []);
  if (changes.length === 0) return section;
  const markdown = changes.reduce((lines, { replace, through, with: replacement }) => {
    const at = lines.indexOf(replace);
    if (at < 0 || lines.indexOf(replace, at + 1) >= 0) {
      throw new Error(`a variant replaces a line that the instruction section ${section.id} doesn't have once: ${replace}`);
    }
    const last = through === undefined ? at : lines.indexOf(through, at + 1);
    if (last < 0 || (through !== undefined && lines.indexOf(through, last + 1) >= 0)) {
      throw new Error(`a variant replaces lines through one that the instruction section ${section.id} doesn't have once after ${replace}: ${through}`);
    }
    return [...lines.slice(0, at), ...replacement, ...lines.slice(last + 1)];
  }, section.markdown);
  return { ...section, markdown };
}

/**
 * The operation with the fields the variants give it, a later variant's over an earlier one's; the
 * operation itself when they change none of it.
 * @throws on a variant there isn't
 */
export function operationIn<T extends Operation<string>>(operation: T, ids: readonly string[]): T {
  const changes = variantsOf(ids).flatMap((variant) => variant.operations[operation.name] ?? []);
  return changes.length === 0 ? operation : Object.assign({}, operation, ...changes);
}

/**
 * The operations the variants add, in the order given, each with the fields the variants give it,
 * as operationIn gives them; none for variants that add none.
 * @throws on a variant there isn't
 */
export function addedOperations(ids: readonly string[]): Operation<string>[] {
  return variantsOf(ids).flatMap((variant) => variant.adds?.operations ?? []).map((operation) => operationIn(operation, ids));
}

/**
 * The Markdown of the guides of the variants' added operations, in the order given, or '' for
 * variants that add none.
 * @throws on a variant there isn't
 */
export function addedGuide(ids: readonly string[]): string {
  return variantsOf(ids).flatMap((variant) => (variant.adds === undefined ? [] : [variant.adds.guide.join('\n')])).join('\n\n');
}
