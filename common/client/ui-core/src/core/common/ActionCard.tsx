import type { ReactNode } from 'react';
import { Anchor, Box, Card, Group, Highlight, Text } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { CustomStack } from '@microquant/ui-kit/core/custom/CustomStack.tsx';
import { Link } from '@tanstack/react-router';

import { FavoriteStar } from '../../dashboards/toolbar/FavoriteStar.tsx';
import useAppRouter from '../hooks/useAppRouter.tsx';

const useStyles = createStyles((theme, _, u) => ({
  card: {
    [u.dark]: {
      backgroundColor: theme.colors.dark[6],
    },
    [u.light]: {
      backgroundColor: theme.colors.gray[0],
    },
  },

  title: {
    fontFamily: `Greycliff CF, ${theme.fontFamily}`,
    fontWeight: 700,
  },

  item: {
    display: 'flex',
    flexDirection: 'column',
    cursor: 'pointer',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    borderRadius: theme.radius.md,
    transition: 'box-shadow 150ms ease, transform 100ms ease',
    height: '100%',

    '&:hover': {
      transform: 'scale(1.05)',
      zIndex: 1,
    },
  },
  cardTitle: {
    fontFamily: 'var(--font-raleway)',
    userSelect: 'none',
  },
  cardDetails: {
    userSelect: 'none',
  },
}));

// What every card shows on hover, and the outline round it while the focus is in it. A star
// that isn't a favorite's shows on hover and while the focus is in the card, so the keyboard
// reaches it, and all the time on a touch screen.
const CARD_SX = {
  cursor: 'pointer',
  transition: 'box-shadow 150ms ease, transform 100ms ease',
  height: '100%',

  '& [data-star]:not([data-favorite])': { opacity: 0 },
  '&:hover [data-star], &:focus-within [data-star]': { opacity: 1 },
  '@media (hover: none)': { '& [data-star]:not([data-favorite])': { opacity: 1 } },

  '&:hover': {
    transform: 'scale(1.05)',
    zIndex: 1,
  },

  '&:focus-within': {
    outline: '2px solid var(--mantine-primary-color-filled)',
    outlineOffset: '2px',
  },
};

// Above the card's link, whose area covers the card, so that a click on them is theirs
const ABOVE_THE_LINK = { position: 'relative', zIndex: 1 } as const;

/**
 * A card, such as a dagboard's on the Dagboards page: its icon, its title, its tags and its
 * description, and its star, which adds it to the favorites or takes it out. With `href`, its title
 * is the card's link, whose area covers the whole card, so a click anywhere else on it follows the
 * link, but the star and the tags are buttons beside the link, not inside it: a screen reader
 * names the link by the title alone, and each button by what it does. The link carries the rest of
 * the props, such as the class and the indexes that the arrow keys move between cards by.
 */
export function AnimatedCard({
  icon,
  title,
  titlePrefix,
  description,
  onClick,
  isFavorite,
  addFavorite,
  href,
  'data-tour': dataTour,
  highlight = '',
  tags,
  ...otherProps
}: {
  icon?: string;
  title: string;
  titlePrefix?: string;
  description?: string;
  isFavorite?: boolean;
  addFavorite?: () => void;
  onClick?: () => void;
  href?: string;
  'data-tour'?: string;
  highlight?: string;
  /** What the card shows under its title, such as its tags */
  tags?: ReactNode;
  className?: string;
}) {
  const { classes } = useStyles();
  const { push } = useAppRouter();

  const name = (
    <Group align="center" gap={4} justify="center">
      {titlePrefix && (
        <Text
          c="dimmed"
          className={classes.cardDetails}
          sx={(theme) => ({ fontSize: theme.headings.sizes.h4.fontSize })}
        >
          {`${titlePrefix} /`}
        </Text>
      )}

      {/* As wide as the card at most: a long word, such as a dagboard named in one, wraps,
          where it ran past both of the card's edges and only its middle showed */}
      <Highlight
        highlight={highlight}
        maw="100%"
        sx={(theme) => ({
          textAlign: 'center',
          overflowWrap: 'anywhere',
          '&>span': {
            fontSize: theme.headings.sizes.h4.fontSize,
          },
        })}
      >
        {title}
      </Highlight>
    </Group>
  );

  const body = (
    <>
      <CustomStack clamped align="center">
        {icon && (
          <CustomIcon icon={icon} size="lg" color="var(--mantine-color-text)" />
        )}

        {href ? (
          <Anchor
            component={Link}
            to={href}
            onClick={(e) => {
              e.preventDefault();
              push(href);
            }}
            underline="never"
            c="inherit"
            maw="100%"
            sx={{
              // The link's area covers the card
              '&::after': { content: '""', position: 'absolute', inset: 0 },
              '&:focus-visible': { outline: 'none' },
            }}
            {...otherProps}
          >
            {name}
          </Anchor>
        ) : (
          name
        )}

        {tags && (
          <Group w="100%" justify="center" gap={4} style={ABOVE_THE_LINK}>
            {tags}
          </Group>
        )}

        {description && (
          // As wide as the card at most: since Mantine 8 an accordion's text breaks a word only once
          // it overflows, so a long name, such as a brick's, would widen it
          <Highlight
            highlight={highlight}
            fz="sm"
            c="dimmed"
            lineClamp={3}
            maw="100%"
            className={classes.cardDetails}
            sx={{ textAlign: 'center' }}
          >
            {description}
          </Highlight>
        )}
      </CustomStack>

      {/* After the link and the tags, in the order the keyboard reaches them */}
      {isFavorite != undefined && (
        <Box
          pos="absolute"
          top={8}
          right={8}
          style={{ zIndex: 1 }}
          onClick={(e) => e.stopPropagation()}
        >
          <FavoriteStar
            favorite={isFavorite}
            name={titlePrefix ? `${titlePrefix} / ${title}` : title}
            onClick={() => addFavorite?.()}
            size="md"
            tourId="Add to favorites"
          />
        </Box>
      )}
    </>
  );

  return href ? (
    <Card data-tour={dataTour} shadow="md" radius="md" pos="relative" sx={CARD_SX}>
      {body}
    </Card>
  ) : (
    <Card
      data-tour={dataTour}
      shadow="md"
      radius="md"
      onClick={() => onClick?.()}
      tabIndex={0}
      sx={CARD_SX}
      {...otherProps}
    >
      {body}
    </Card>
  );
}
