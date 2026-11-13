import { t } from '@microquant/model/core/i18n/locale';
import type { ChatOperationJson } from '@microquant/api-core';
import { displayText } from '@microquant/contracts/names';

import { functionNameToInfo } from '../../functions/utils/fn-utils.ts';
import type { Scope } from '../tenant/scope.ts';

/** What an answer's operation made, as the panel shows it on one line, and where it opens. */
interface OperationLine {
  text: string;
  /** The page of what it made, unless its id can't be read. */
  to?: string;
}

/**
 * The line of an operation: a Logic Brick created, whose id looks like `_private/double`, a
 * dagboard saved, whose id looks like `mq.dagboard.Dagboard/test/shared/price-date-range-dashboard`,
 * or an Input or Viz Brick created, whose id is its kind and type, such as
 * `visualization/Sales Bars`, which opens the dagboard the answer saved, among its `operations`.
 */
export function operationLine(
  { type, id = '' }: ChatOperationJson,
  scope: Scope,
  operations: ChatOperationJson[] = []
): OperationLine {
  switch (type) {
    case 'create_function': {
      try {
        const fnInfo = functionNameToInfo(id, scope);
        return {
          text: t('Created the Logic Brick {name}', { name: fnInfo.name }),
          to: scope.links.function(fnInfo),
        };
      } catch {
        return { text: t('Created the Logic Brick {name}', { name: displayText(id) }) };
      }
    }
    case 'save_dagboard': {
      const saved = dagboardOf(id);
      if (!saved) {
        return { text: t('Saved {name}', { name: displayText(id) }) };
      }
      return {
        text: t('Saved the dagboard {name}', { name: saved.dashboardId }),
        to: scope.links.dashboard(saved.org, saved.bucket, saved.dashboardId),
      };
    }
    case 'create_widget': {
      const slash = id.indexOf('/');
      const brick = WIDGET_BRICKS[id.slice(0, slash)];
      const widgetType = id.slice(slash + 1);
      if (slash < 0 || brick === undefined || widgetType === '') {
        return { text: t('Created the widget {name}', { name: id }) };
      }
      const saved = operations
        .filter((operation) => operation.type === 'save_dagboard')
        .at(-1);
      const to = saved && operationLine(saved, scope).to;
      return {
        text: t('Created the {brick} {name}', { brick, name: widgetType }),
        ...(to !== undefined && { to }),
      };
    }
    // Another operation, or one with no type: its type and its id as they are
    default:
      return { text: `${type} ${displayText(id)}` };
  }
}

/**
 * The dagboards an answer's operations saved, by their buckets and ids, such as `shared/prices`,
 * which the page reads again.
 */
export function savedDagboards(operations: ChatOperationJson[]): string[] {
  return operations.flatMap(({ type, id = '' }) => {
    const saved = type === 'save_dagboard' ? dagboardOf(id) : undefined;
    return saved ? [`${saved.bucket}/${saved.dashboardId}`] : [];
  });
}

/**
 * The bricks an answer's operations created, by their ids, such as `_private/double`, which the
 * function list and their pages read again.
 */
export function createdBricks(operations: ChatOperationJson[]): string[] {
  return operations.flatMap(({ type, id = '' }) =>
    type === 'create_function' && id !== '' ? [id] : []
  );
}

/**
 * The org, bucket and id of a saved dagboard's resource id,
 * `mq.dagboard.Dagboard/<org>/<bucket>/<id>`, or undefined when it doesn't read.
 * The bucket is everything between the org and the id, as a published source's
 * is a repo's URI, such as `github.com/acme/rates`.
 */
function dagboardOf(
  id: string
): { org: string; bucket: string; dashboardId: string } | undefined {
  const [, org, ...rest] = id.split('/');
  const dashboardId = rest.pop();
  const bucket = rest.join('/');
  if (!org || !dashboardId || rest.length === 0 || rest.includes('')) {
    return undefined;
  }
  return { org, bucket, dashboardId };
}

// What the panel calls a widget the assistant made, by its kind
const WIDGET_BRICKS: Record<string, string | undefined> = {
  input: 'Input Brick',
  visualization: 'Viz Brick',
};

/** An answer's operations, each once, in the order they were first made, as the panel lists them. */
export function madeOnce(operations: ChatOperationJson[]): ChatOperationJson[] {
  const seen = new Set<string>();
  return operations.filter(({ type, id = '' }) => {
    const key = `${type}\n${id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Where the panel goes once an answer's operations land: the dagboard it saved, which ends a build
 * from the prompt, else what it made last that has a page, which an Input or Viz Brick
 * hasn't: it opens with the dagboard that uses it.
 */
export function operationToOpen(
  operations: ChatOperationJson[]
): ChatOperationJson | undefined {
  return (
    operations.filter(({ type }) => type === 'save_dagboard').at(-1) ??
    operations.filter(({ type }) => type !== 'create_widget').at(-1)
  );
}
