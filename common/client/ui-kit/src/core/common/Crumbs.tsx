import { t } from '@microquant/model/core/i18n/locale';
import { cloneElement, isValidElement, type CSSProperties, type ReactNode } from 'react';
import { Box, Breadcrumbs, rem } from '@mantine/core';

/** One part of a breadcrumb trail, and how it shares the trail's width with the others. */
export interface Crumb {
  /** A key that stays the same while the part does */
  key: string;
  content: ReactNode;
  /** Its flex, as a flex item of the trail: the browser's default unless given */
  flex?: CSSProperties['flex'];
  /** Its least width, so a part that is cut short keeps its first letters */
  minWidth?: CSSProperties['minWidth'];
}

/**
 * A breadcrumb trail on one line, looking as Mantine's Breadcrumbs do: a navigation landmark
 * named Breadcrumb that holds an ordered list of `crumbs`, from the furthest up to the page
 * itself, which is marked as the current page. The separators between the parts are drawn, but
 * screen readers skip them, as the list already says where one part ends.
 */
export function Crumbs({
  crumbs,
  separator = '/',
  separatorMargin = 6,
}: {
  crumbs: Crumb[];
  separator?: ReactNode;
  /** The space on each side of a separator, in px */
  separatorMargin?: number;
}) {
  const { classes } = Breadcrumbs;
  return (
    <Box component="nav" aria-label={t('Breadcrumb')} miw={0} display="flex">
      <Box
        component="ol"
        className={classes.root}
        miw={0}
        m={0}
        p={0}
        style={{
          '--bc-separator-margin': rem(separatorMargin),
          flexWrap: 'nowrap',
          listStyle: 'none',
        }}
      >
        {crumbs.map(({ key, content, flex, minWidth }, index) => (
          <Box
            component="li"
            key={key}
            display="flex"
            miw={minWidth ?? 0}
            style={{ alignItems: 'center', flex }}
            aria-current={index === crumbs.length - 1 ? 'page' : undefined}
          >
            {index > 0 && (
              <Box
                component="span"
                aria-hidden
                className={classes.separator}
                style={{ flexShrink: 0 }}
              >
                {separator}
              </Box>
            )}
            {/* On one line, as tall as its text, as Mantine's Breadcrumbs have each part */}
            {isValidElement<{ className?: string }>(content)
              ? cloneElement(content, {
                  className: [classes.breadcrumb, content.props.className]
                    .filter(Boolean)
                    .join(' '),
                })
              : content}
          </Box>
        ))}
      </Box>
    </Box>
  );
}
