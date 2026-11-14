// Replacing a node's brick with another while keeping its wiring: where each of the
// node's slots goes on the new brick, and the dagboard with the brick replaced, its wires and
// aliases moved to the slots they map to.
import type {
  DashboardWrapper,
  Edge,
  FunctionNode,
  NodeSlot,
  NodeType,
} from '../types/DashboardWrapper.ts';
import type { NamedVariable } from '../types/LatestWidgetConfig.ts';

/**
 * Whether a wire can carry an output's value to an input: the same container, and the same data
 * type or `unknown` on either side. The graph editor draws only such wires.
 */
export function slotsMatch(output?: NamedVariable, input?: NamedVariable): boolean {
  return (
    output?.container == input?.container &&
    (output?.type == 'unknown' || input?.type == 'unknown' || output?.type == input?.type)
  );
}

/** Where each of a node's slots goes on another brick, by name: the new brick's slot, or null for none. */
export interface SlotMapping {
  inputs: Record<string, string | null>;
  outputs: Record<string, string | null>;
}

/** The slots that a mapping is between. */
export type Slots = Pick<NodeType, 'inputs' | 'outputs'>;

// Maps `from` onto `to`: the slot of the same name, where its type matches, then, while any slot
// is left on both sides, the only one left of a matching type, where that is the only one left on
// its side that it matches too
function mapSide(from: NamedVariable[], to: NamedVariable[]): Record<string, string | null> {
  const mapped: Record<string, string | null> = {};
  const taken = new Set<string>();
  from.forEach((slot) => {
    const same = to.find((other) => other.name === slot.name);
    if (same && slotsMatch(slot, same)) {
      mapped[slot.name] = same.name;
      taken.add(same.name);
    }
  });
  const open = () => ({
    from: from.filter((slot) => mapped[slot.name] === undefined),
    to: to.filter((slot) => !taken.has(slot.name)),
  });
  for (let left = open(); left.from.length > 0 && left.to.length > 0; left = open()) {
    const pair = left.from
      .map((slot) => [slot, left.to.filter((other) => slotsMatch(slot, other))] as const)
      .find(
        ([, matches]) =>
          matches.length === 1 &&
          left.from.filter((other) => slotsMatch(other, matches[0])).length === 1,
      );
    if (pair === undefined) break;
    mapped[pair[0].name] = pair[1][0]!.name;
    taken.add(pair[1][0]!.name);
  }
  from.forEach((slot) => {
    mapped[slot.name] ??= null;
  });
  return mapped;
}

/**
 * Where each of `from`'s inputs and outputs goes on `to`, as Replace brick… first proposes it: the
 * slot of the same name where its type matches, then the only slot left of a matching type, and
 * none for the rest. No two slots map to one.
 */
export function mapSlots(from: Slots, to: Slots): SlotMapping {
  return {
    inputs: mapSide(from.inputs, to.inputs),
    outputs: mapSide(from.outputs, to.outputs),
  };
}

/**
 * A node's slots once its type is switched to one with the slots `to`: each of `to`'s, or the
 * node's own slot of the same name, type and container, which keeps its value. A slot's name is
 * what the widget reads its value by, so a slot of another name is never kept in its place.
 */
export function switchedSlots(from: Slots, to: Slots): Slots {
  const keep = (own: NamedVariable[], next: readonly NamedVariable[]) =>
    next.map(
      (slot) =>
        own.find(
          (mine) =>
            mine.name === slot.name && mine.type === slot.type && mine.container === slot.container,
        ) ?? slot,
    );
  return { inputs: keep(from.inputs, to.inputs), outputs: keep(from.outputs, to.outputs) };
}

/** The parts of a dagboard that replacing a brick changes. */
export type Wiring = Pick<DashboardWrapper, 'nodesById' | 'edges' | 'nodeAliases'>;

/** A replace's result: the dagboard's changed parts, and the wires and aliases that went, as they were. */
export interface Replaced extends Wiring {
  dropped: { edges: Edge[]; aliases: Record<string, NodeSlot> };
}

/**
 * The dagboard with the brick of each of `nodeIds` replaced by `node`'s, each slot going where
 * `mapping` says. Each node keeps its id, its settings, and the fixtures of the inputs that map;
 * its wires and the aliases of its outputs move to the slots theirs map to. The wires and aliases
 * of slots that map to none go, as do wires whose slots' types no longer match, and are returned
 * in `dropped`. A mapping to a slot `node` doesn't have is none, and where two slots map to one,
 * the first one's keeps it.
 */
export function replaceBrick(
  dagboard: Wiring,
  nodeIds: number[],
  node: FunctionNode,
  mapping: SlotMapping,
): Replaced {
  const replacing = new Set(nodeIds.filter((id) => dagboard.nodesById[id]?.type === 'function'));
  const to = slotOnNode(node, mapping);
  const nodesById = replaceNodes(dagboard.nodesById, replacing, node, to);
  const { edges, dropped: droppedEdges } = moveWires(dagboard.edges, nodesById, replacing, to);
  const { nodeAliases, dropped: droppedAliases } = moveAliases(dagboard.nodeAliases, replacing, to);
  return {
    nodesById,
    edges,
    nodeAliases,
    dropped: { edges: droppedEdges, aliases: droppedAliases },
  };
}

/** Where a replaced node's slot goes on the new brick: its slot's name, or null for none. */
type SlotOnNode = (side: keyof SlotMapping, name: string) => string | null;

// The slot `mapping` gives a replaced node's slot on `node`, or null where it gives none or names
// a slot `node` doesn't have
function slotOnNode(node: FunctionNode, mapping: SlotMapping): SlotOnNode {
  return (side, name) => {
    const slot = mapping[side][name];
    const slots = side === 'inputs' ? node.inputs : node.outputs;
    return slot != null && slots.some((other) => other.name === slot) ? slot : null;
  };
}

// The nodes with each of `replacing` given `node`'s brick: its function, doc and slots, with the
// fixture of each of its inputs that maps to an input of a matching type
function replaceNodes(
  nodes: Wiring['nodesById'],
  replacing: Set<number>,
  node: FunctionNode,
  to: SlotOnNode,
): Wiring['nodesById'] {
  const nodesById = { ...nodes };
  replacing.forEach((id) => {
    const old = nodes[id] as FunctionNode;
    const fixtures = new Map(
      old.inputs
        .filter((input) => input.fixtureValue !== undefined)
        .map((input) => [to('inputs', input.name), input] as const)
        .filter(([name]) => name !== null),
    );
    nodesById[id] = {
      ...old,
      functionId: node.functionId,
      doc: node.doc,
      inputs: node.inputs.map((input) => {
        const before = fixtures.get(input.name);
        return before !== undefined && slotsMatch(before, input)
          ? ({ ...input, fixtureValue: before.fixtureValue } as NamedVariable)
          : input;
      }),
      outputs: node.outputs,
    };
  });
  return nodesById;
}

// The wires once the nodes are replaced, in `nodesById`: a replaced node's wires move to the slots
// theirs map to, and the rest stay as they are. The wires that go are returned as they were
function moveWires(
  before: Edge[],
  nodesById: Wiring['nodesById'],
  replacing: Set<number>,
  to: SlotOnNode,
): { edges: Edge[]; dropped: Edge[] } {
  const edges: Edge[] = [];
  const dropped: Edge[] = [];
  const wired = new Set<string>();
  before.forEach((edge) => {
    const sourceVariableName = replacing.has(edge.sourceNodeId)
      ? to('outputs', edge.sourceVariableName)
      : edge.sourceVariableName;
    const targetVariableName = replacing.has(edge.targetNodeId)
      ? to('inputs', edge.targetVariableName)
      : edge.targetVariableName;
    // A wire of a replaced node is kept where both its slots map, they match, and no wire kept
    // before it ends at the same input
    const target = `${edge.targetNodeId}:${targetVariableName}`;
    const keeps =
      (!replacing.has(edge.sourceNodeId) && !replacing.has(edge.targetNodeId)) ||
      (sourceVariableName !== null &&
        targetVariableName !== null &&
        !wired.has(target) &&
        slotsMatch(
          nodesById[edge.sourceNodeId]?.outputs.find((o) => o.name === sourceVariableName),
          nodesById[edge.targetNodeId]?.inputs.find((i) => i.name === targetVariableName),
        ));
    if (keeps && sourceVariableName !== null && targetVariableName !== null) {
      edges.push({ ...edge, sourceVariableName, targetVariableName });
      wired.add(target);
    } else {
      dropped.push(edge);
    }
  });
  return { edges, dropped };
}

// The aliases once the nodes are replaced: an alias of a replaced node's output moves to the
// output it maps to, and goes where it maps to none or an alias kept before it names the same
// output. The aliases that go are returned as they were
function moveAliases(
  before: Wiring['nodeAliases'],
  replacing: Set<number>,
  to: SlotOnNode,
): { nodeAliases: Record<string, NodeSlot>; dropped: Record<string, NodeSlot> } {
  const nodeAliases: Record<string, NodeSlot> = {};
  const dropped: Record<string, NodeSlot> = {};
  const aliased = new Set<string>();
  Object.entries(before).forEach(([alias, slot]) => {
    const slotKey = replacing.has(slot.nodeId) ? to('outputs', slot.slotKey) : slot.slotKey;
    const key = `${slot.nodeId}:${slotKey}`;
    if (slotKey === null || aliased.has(key)) {
      dropped[alias] = slot;
    } else {
      nodeAliases[alias] = { nodeId: slot.nodeId, slotKey };
      aliased.add(key);
    }
  });
  return { nodeAliases, dropped };
}

/**
 * The dagboard's wires and aliases once node `nodeId`'s slots have changed from `before` to what
 * `nodesById` has now, as the out-of-sync fix changes a brick's: the wires and aliases of slots it
 * no longer has go, as do the wires of slots whose type changed so that they no longer match. A
 * slot whose type didn't change keeps its wires as they were.
 */
export function pruneWiring(
  dagboard: Wiring,
  nodeId: number,
  before: Slots,
): Pick<Wiring, 'edges' | 'nodeAliases'> {
  const node = dagboard.nodesById[nodeId];
  if (node === undefined) return dagboard;
  const changed = (was: NamedVariable | undefined, now: NamedVariable | undefined) =>
    was?.type !== now?.type || was?.container !== now?.container;
  const edges = dagboard.edges.filter((edge) => {
    const source = dagboard.nodesById[edge.sourceNodeId];
    const target = dagboard.nodesById[edge.targetNodeId];
    const output = source?.outputs.find((o) => o.name === edge.sourceVariableName);
    const input = target?.inputs.find((i) => i.name === edge.targetVariableName);
    if (edge.sourceNodeId === nodeId) {
      const was = before.outputs.find((o) => o.name === edge.sourceVariableName);
      if (output === undefined) return false;
      if (changed(was, output) && !slotsMatch(output, input)) return false;
    }
    if (edge.targetNodeId === nodeId) {
      const was = before.inputs.find((i) => i.name === edge.targetVariableName);
      if (input === undefined) return false;
      if (changed(was, input) && !slotsMatch(output, input)) return false;
    }
    return true;
  });
  const nodeAliases = Object.fromEntries(
    Object.entries(dagboard.nodeAliases).filter(
      ([, slot]) => slot.nodeId !== nodeId || node.outputs.some((o) => o.name === slot.slotKey),
    ),
  );
  return { edges, nodeAliases };
}
