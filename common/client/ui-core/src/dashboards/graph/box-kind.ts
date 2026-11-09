// What tells a graph's boxes apart: each box's kind, its label and its colour, and the name and
// line a box shows under its kind's icon.
import { t } from '@microquant/model/core/i18n/locale';
import type { BrickIconKind } from '@microquant/ui-kit/core/icons/brick-icons.ts';

import { brickNameOf } from '../../functions/utils/fn-utils.ts';
import type { BoxData, NodeType } from './graph-model.ts';
import { KIND_TINT, KIND_TINT_VARIABLE } from './runtime-box.ts';

/**
 * A box's kind, as its colour and the legend tell them apart: its node's type, with a Link Brick
 * apart from the Logic Bricks
 */
export type BoxKind = NodeType | 'link';

/** A box's kind: a Link Brick's, from its brick's kind, or its node's type */
export function boxKindOf({
  nodeType,
  brickKind,
}: Pick<BoxData, 'nodeType' | 'brickKind'>): BoxKind {
  return nodeType === 'function' && brickKind === 'link' ? 'link' : nodeType;
}

/** What the legend and a box's label call each kind of box */
export const KIND_LABELS: Record<BoxKind, string> = {
  get inputWidget() {
    return t('Input');
  },
  function: 'Logic Brick',
  link: 'Link Brick',
  get vizWidget() {
    return t('Chart');
  },
};

/**
 * Each kind's brick, whose icon's colour its box has: Input's orange, Logic's green, Link's violet
 * and Viz's blue
 */
export const KIND_BRICKS: Record<BoxKind, BrickIconKind> = {
  inputWidget: 'input',
  function: 'logic',
  link: 'link',
  vizWidget: 'viz',
};

/**
 * A kind's colour, its brick icon's, as the theme sets it in each scheme (BRICK_COLORS in ui-kit),
 * else the text colour, as the icon has it
 */
export function kindColor(kind: BoxKind): string {
  return `var(--mq-${KIND_BRICKS[kind]}-brick-color, currentColor)`;
}

/**
 * A compact box's background for its kind: its brick icon's colour, mixed into the page's
 * at the scheme's share (KIND_TINT), which the label reads on in both schemes
 */
export function kindTint(kind: BoxKind): string {
  return `color-mix(in srgb, ${kindColor(kind)} var(${KIND_TINT_VARIABLE}, ${KIND_TINT.light}), var(--mantine-color-body))`;
}

/**
 * A box's name and the line under it: a brick's function and its module, without the org, and a
 * widget's label and its kind, as "Text Input". What has no line has its kind's label there.
 */
export function boxText({
  node,
  nodeType,
  subtype,
}: Pick<BoxData, 'node' | 'nodeType' | 'subtype'>): {
  name: string;
  line: string;
} {
  if (node.type === 'function') {
    const { name, module } = brickNameOf(node.functionId);
    return { name, line: module || KIND_LABELS[nodeType] };
  }
  return node.label
    ? { name: node.label, line: subtype }
    : { name: subtype, line: KIND_LABELS[nodeType] };
}
