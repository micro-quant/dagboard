import { Title } from '@mantine/core';

interface VizCardTitleProps {
  label: string;
  /** Its id, which names the widget's table */
  id?: string;
  // A report shows the whole title, on as many lines as it takes
  clamped: boolean;
}

/**
 * A Viz Brick card's title, on one line cut with "…" on a dagboard.
 * Its space below is a margin: -webkit-line-clamp hides the next lines only within the content
 * box, so a bottom padding would show the tops of the second line.
 * The full title shows on hover, and stays the heading's accessible name.
 */
export function VizCardTitle({ label, id, clamped }: VizCardTitleProps) {
  return (
    <Title
      id={id}
      order={4}
      fz="md"
      fw={600}
      ta="left"
      lineClamp={clamped ? 1 : undefined}
      title={clamped ? label : undefined}
      style={{ flex: '0 0 auto' }}
      mb="xs"
    >
      {label}
    </Title>
  );
}
