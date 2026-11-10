import type { FunctionsMetadataJson } from '@microquant/contracts/shared/faasd';
import type {
  QueryObserverResult,
  RefetchOptions,
} from '@tanstack/react-query';

import useAllFunctions from '../../../dashboards/hooks/useAllFunctions.ts';
import {
  brickPlace,
  brickSignature,
  type BrickPlace,
  type BrickSignature,
} from '../../../functions/utils/brick-signature.ts';
import {
  brickKindOf,
  functionNameToInfo,
  removeOrgPrefix,
  type BrickKind,
} from '../../../functions/utils/fn-utils.ts';
import type { Scope } from '../../tenant/scope.ts';
import type { BrickTypes } from './BrickTypeFilter.tsx';
import { placeKey } from './place-key.ts';

/** A brick as the list shows it. */
export interface BrickData {
  fnModule: string;
  /**
   * Its id as people read it, which the search matches: its module path for the user's own, such
   * as `trend.decompose`, and `microquant/brickutils/txt.uppercase` for a library's, as its place
   * shows it, never the internal names, such as `_root.lib`, the app never shows.
   */
  shownId: string;
  doc: string | undefined;
  kind: BrickKind;
  signature: BrickSignature;
  place: BrickPlace;
}

/** Which bricks the list shows. */
interface BrickQuery {
  search: string;
  limit?: number;
  scope: Scope;
  inputType?: string | null;
  outputType?: string | null;
}

/** The bricks the list shows, and how many there are of each kind, with the types they take and give. */
interface FunctionData {
  results: BrickData[];

  refetch: (
    options?: RefetchOptions
  ) => Promise<QueryObserverResult<FunctionsMetadataJson, Error>>;

  /** How many bricks of each kind there are. */
  totals: Record<BrickKind, number>;

  /** The types the bricks of each kind take and give. */
  types: Record<BrickKind, BrickTypes>;

  isLoading: boolean;
  /** Whether their read failed, with none read before to show. */
  failed: boolean;
}

/**
 * The bricks whose id as people read it, description or slot names have `search` in them, ignoring
 * the spaces around it, and, where they're given, that take `inputType` and give `outputType`, the
 * user's own first, then by where they're kept and their names.
 */
const useFunctionData = (params: BrickQuery): FunctionData => {
  const {
    data: functionsMetadata,
    refetch,
    isLoading,
    isError,
  } = useAllFunctions();
  const items: BrickData[] = Object.entries(functionsMetadata?.items || {}).map(
    ([fnModule, fn]) => {
      const fnInfo = functionNameToInfo(fnModule, params.scope);
      return {
        fnModule,
        shownId:
          fnInfo.type === 'private' ? fnInfo.name : removeOrgPrefix(fnModule),
        doc: fn.doc,
        kind: brickKindOf(fn),
        signature: brickSignature(fn),
        place: brickPlace(fnInfo),
      };
    }
  );

  const lowerSearch = params.search.trim().toLowerCase();
  const has = (text: string | undefined) =>
    text !== undefined && text.toLowerCase().includes(lowerSearch);

  let filtered = items.filter(
    ({ shownId, doc, signature: { inputs, outputs } }) =>
      (has(shownId) ||
        has(doc) ||
        [...inputs, ...outputs].some(({ name }) => has(name))) &&
      (!params.inputType ||
        inputs.some(({ type }) => type === params.inputType)) &&
      (!params.outputType ||
        outputs.some(({ type }) => type === params.outputType))
  );

  filtered = [...filtered].sort(
    (a, b) =>
      Number(b.place.own) - Number(a.place.own) ||
      placeKey(a.place).localeCompare(placeKey(b.place)) ||
      a.fnModule.localeCompare(b.fnModule)
  );

  if (params.limit) {
    filtered = filtered.slice(0, params.limit);
  }

  const { totals, types } = kindsOf(items);
  return {
    results: filtered,
    refetch,
    totals,
    types,
    isLoading,
    failed: isError && functionsMetadata === undefined,
  };
};

export default useFunctionData;

/** How many of `items` there are of each kind, and the types each kind's take and give, sorted. */
function kindsOf(items: BrickData[]): Pick<FunctionData, 'totals' | 'types'> {
  const totals = { logic: 0, link: 0 };
  const typeSets = {
    logic: { inputs: new Set<string>(), outputs: new Set<string>() },
    link: { inputs: new Set<string>(), outputs: new Set<string>() },
  };
  items.forEach(({ kind, signature }) => {
    totals[kind]++;
    signature.inputs.forEach(({ type }) => typeSets[kind].inputs.add(type));
    signature.outputs.forEach(({ type }) => typeSets[kind].outputs.add(type));
  });
  const sorted = (set: Set<string>) => [...set].sort();
  const types = {
    logic: {
      inputs: sorted(typeSets.logic.inputs),
      outputs: sorted(typeSets.logic.outputs),
    },
    link: {
      inputs: sorted(typeSets.link.inputs),
      outputs: sorted(typeSets.link.outputs),
    },
  };
  return { totals, types };
}
