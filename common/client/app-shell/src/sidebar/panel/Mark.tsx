// What a favorite's or a recent one's row shows before its name: a dagboard's dot, or a brick's icon.
import { Box, Text } from '@mantine/core';
import { DAGBOARD_FUNCTION_ICON, LINK_BRICK_ICON } from '@microquant/ui-kit/core/utils/constants.ts';
import type { RecentItem } from '../useRecentItems.ts';
import { dotColor } from './dot.ts';
import { icon } from './icons.tsx';
import type { Classes } from './styles.ts';

/** A dagboard's dot, in the colour its name gives it. */
function Dot({ name, className }: { name: string; className: string }) {
  return <Box component="span" aria-hidden className={className} style={{ backgroundColor: dotColor(name) }} />;
}

/** A dagboard's dot, or a Logic or Link Brick's icon, before its name. */
export function Mark({ classes, item }: { classes: Classes; item: RecentItem }) {
  if (item.kind === 'dagboards') {
    return <Dot name={item.label} className={classes.dot} />;
  }
  return (
    <Text component="span" aria-hidden className={classes.brickMark}>
      {icon(item.kind === 'links' ? LINK_BRICK_ICON : DAGBOARD_FUNCTION_ICON)}
    </Text>
  );
}
