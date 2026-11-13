// DAG validation, from dagger's validateDAG (dagengine/dagutils.go) and nodeSpecs
// (dagengine/nodeutils.go). A node keeps the first error found for it.

import { create } from '@bufbuild/protobuf';
import { OutputSpecSchema, type DAG, type InputSpec, type Node, type OutputSpec } from '@microquant/contracts/shared/dag';
import type { Error as WireError } from '@microquant/contracts/shared/wire_types';
import { NodeErr } from './errors.ts';
import { arcsNodes, findCycles, intArcs, type IntArc } from './graph.ts';
import { compatibleDataTypes } from './typecheck.ts';

export type BadNodeMap = Map<number, WireError>;

function addBadNode(bad: BadNodeMap, nid: number, err: NodeErr): void {
  if (!bad.has(nid)) {
    bad.set(nid, err.wire);
  }
}

export const nodeOf = (dag: DAG, nid: number): Node | undefined => dag.nodes[nid];

// The node ids, in ascending order.
export const nodeIds = (dag: DAG): number[] => Object.keys(dag.nodes).map(Number);

// Whether the DAG has nodes. Over gRPC, dagger can't tell a DAG without nodes from one
// with an empty map, and treats both as no DAG.
export const hasNodes = (dag: DAG | undefined): dag is DAG => dag !== undefined && nodeIds(dag).length > 0;

// The input and output slots a node declares.
export function nodeSpecs(node: Node | undefined): [Map<string, InputSpec | undefined>, Map<string, OutputSpec | undefined>] {
  const ins = new Map<string, InputSpec | undefined>();
  const outs = new Map<string, OutputSpec | undefined>();
  const union = node?.union;
  if (union?.case === 'function' || union?.case === 'widget') {
    for (const i of union.value.inputs) {
      ins.set(i.name, i.spec);
    }
    for (const o of union.value.outputs) {
      outs.set(o.name, o.spec);
    }
  } else if (union?.case === 'passthrough') {
    // A passthrough node's outputs are its inputs, with their types.
    for (const i of union.value.inputs) {
      ins.set(i.name, i.spec);
      outs.set(i.name, create(OutputSpecSchema, { dataType: i.spec?.dataType }));
    }
  }
  return [ins, outs];
}

// Arcs to nodes the DAG doesn't have
function checkArcNodes(dag: DAG, arcs: IntArc[], bad: BadNodeMap): void {
  for (const nid of arcsNodes(arcs)) {
    if (nodeOf(dag, nid) === undefined) {
      addBadNode(bad, nid, new NodeErr('MISSING_NODE', 'Arc with non-existing node'));
    }
  }
}

// The nodes of each cycle
function checkCycles(arcs: IntArc[], bad: BadNodeMap): void {
  for (const cycle of findCycles(arcs)) {
    for (const nid of cycle) {
      addBadNode(bad, nid, new NodeErr('CYCLE').withJsonDetails('nodes', cycle));
    }
  }
}

// Several arcs into one slot. An arc without a target reads as node 0, slot "".
function checkFilledSlots(dag: DAG, bad: BadNodeMap): void {
  const filled = new Map<number, Set<string>>();
  for (const arc of dag.arcs) {
    const nid = arc.target?.nodeId ?? 0;
    const slot = arc.target?.slotKey ?? '';
    const slots = filled.get(nid) ?? new Set();
    if (slots.has(slot)) {
      addBadNode(bad, nid, new NodeErr('INCOMPATIBLE_INPUT', 'Multiple incoming arcs').withJsonDetails('slot', slot));
    }
    filled.set(nid, slots.add(slot));
  }
}

// Nodes without a kind
function checkNodeKinds(dag: DAG, bad: BadNodeMap): void {
  for (const nid of nodeIds(dag)) {
    if (nodeOf(dag, nid)?.union.case === undefined) {
      addBadNode(bad, nid, new NodeErr('INVALID_NODE', 'Missing Node Union'));
    }
  }
}

// Arcs to missing slots, and between incompatible slots. An arc without a source or a target
// reads as node 0, slot "".
function checkArcSlots(dag: DAG, optimistic: boolean, bad: BadNodeMap): void {
  for (const arc of dag.arcs) {
    const source = arc.source?.nodeId ?? 0;
    const sourceKey = arc.source?.slotKey ?? '';
    const target = arc.target?.nodeId ?? 0;
    const targetKey = arc.target?.slotKey ?? '';
    const outSpecs = nodeSpecs(nodeOf(dag, source))[1];
    if (!outSpecs.has(sourceKey)) {
      addBadNode(bad, source, new NodeErr('MISSING_OUTPUT', 'Arc with non-existing source slot').withJsonDetails('slot', sourceKey));
    }
    const inSpecs = nodeSpecs(nodeOf(dag, target))[0];
    if (!inSpecs.has(targetKey)) {
      addBadNode(bad, target, new NodeErr('MISSING_INPUT', 'Arc with non-existing target slot').withJsonDetails('slot', targetKey));
    }
    if (!compatibleDataTypes(inSpecs.get(targetKey)?.dataType, outSpecs.get(sourceKey)?.dataType, optimistic)) {
      addBadNode(bad, target, new NodeErr('INCOMPATIBLE_INPUT', 'Arc with incompatible slots').withJsonDetails('slot', targetKey));
    }
  }
}

// The DAG's bad nodes, each with the first error found for it: the checks run in this order, so
// an error from an earlier one wins
export function validateDag(dag: DAG | undefined, optimistic: boolean): BadNodeMap {
  const bad: BadNodeMap = new Map();
  if (!hasNodes(dag)) {
    return bad;
  }
  const arcs = intArcs(dag.arcs);
  checkArcNodes(dag, arcs, bad);
  checkCycles(arcs, bad);
  checkFilledSlots(dag, bad);
  checkNodeKinds(dag, bad);
  checkArcSlots(dag, optimistic, bad);
  return bad;
}
