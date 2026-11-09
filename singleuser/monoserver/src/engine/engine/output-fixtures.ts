import type { ComputeRequest, DAG } from '@microquant/contracts/shared/dag';
import { NodeErr } from '../errors.ts';
import { toSlots, type Slots } from '../slots.ts';
import { compatibleValueDataType } from '../typecheck.ts';
import { nodeOf, nodeSpecs, type BadNodeMap } from '../validate.ts';

// Output fixtures, keyed by node id or, under node id -1, by output slot alias. The fixtures that
// fit their slots go in `results`, and those that don't are the bad nodes returned.
export function processOutputFixtures(dag: DAG, fixtures: ComputeRequest['outputFixtures'], results: Map<number, Slots | undefined>, optimistic: boolean): BadNodeMap {
  const bad: BadNodeMap = new Map();
  const fixtureError = (message: string): NodeErr => new NodeErr('INCOMPATIBLE_FIXTURE', message);
  // Node ids come in ascending order and -1 comes last, so aliases add to a node's own
  // fixtures; Go's map order sometimes drops them instead.
  for (const [key, vm] of Object.entries(fixtures)) {
    const nid = Number(key);
    // A fixture with no items has no slots
    const fixture = toSlots(vm) ?? new Map();
    if (nid === -1) {
      for (const [alias, value] of fixture) {
        const vertex = dag.outputSlotAliases[alias];
        if (vertex === undefined) {
          continue;
        }
        const target = vertex.nodeId;
        const slot = vertex.slotKey;
        const node = nodeOf(dag, target);
        if (node === undefined) {
          bad.set(target, fixtureError('missing target node for alias').withJsonDetails('alias', alias).wire);
          continue;
        }
        const outSpecs = nodeSpecs(node)[1];
        if (outSpecs.has(slot) && compatibleValueDataType(value, outSpecs.get(slot)?.dataType, optimistic)) {
          const slots = results.get(target) ?? new Map();
          results.set(target, slots.set(slot, value));
        } else {
          bad.set(target, fixtureError('output fixture type is incompatible').withJsonDetails('alias', alias).withJsonDetails('slot', slot).wire);
        }
      }
      continue;
    }
    const node = nodeOf(dag, nid);
    if (node === undefined) {
      continue;
    }
    const outSpecs = nodeSpecs(node)[1];
    const slots: Slots = new Map();
    for (const [slot, value] of fixture) {
      if (outSpecs.has(slot) && compatibleValueDataType(value, outSpecs.get(slot)?.dataType, optimistic)) {
        slots.set(slot, value);
      } else {
        bad.set(nid, fixtureError('Incompatible output fixture for node').withJsonDetails('slot', slot).wire);
      }
    }
    results.set(nid, slots);
  }
  return bad;
}
