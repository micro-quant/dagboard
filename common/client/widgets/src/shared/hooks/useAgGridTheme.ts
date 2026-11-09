import { useMemo } from 'react';
import { useComputedColorScheme, useMantineTheme } from '@mantine/core';
import { cv } from '@microquant/ui-kit/core/utils/constants.ts';
import { themeQuartz } from 'ag-grid-community';

import { useTableSurface } from '../table-surface.ts';

/** The focus's colour: the primary's text colour, the primary in the light scheme */
export const FOCUS_COLOR = 'var(--mantine-color-anchor)';

export default function useAgGridTheme() {
  const theme = useMantineTheme();
  const colorScheme = useComputedColorScheme(undefined, {
    getInitialValueInEffect: false,
  });
  // On the same surface as the other tables
  const surface = useTableSurface();

  return useMemo(
    () =>
      themeQuartz.withParams({
        backgroundColor: surface.row,
        foregroundColor:
          colorScheme == 'dark' ? theme.white : theme.colors.dark[6],
        headerBackgroundColor: surface.header,
        oddRowBackgroundColor: surface.stripedRow,
        rowHoverColor: surface.hoveredRow,
        fontFamily: theme.fontFamily,
        // The page's weight, which ag-grid 36 no longer inherits by default
        fontWeight: 'inherit',
        fontSize: theme.fontSizes.md,
        accentColor: cv.primary,
        // A focused cell's border and a focused header cell's or checkbox's ring in the primary's
        // text colour, which is 3:1 or more on the rows and the header in both schemes, where the
        // accent is under it in the dark scheme and the ring's half of it in either
        rangeSelectionBorderColor: FOCUS_COLOR,
        focusShadow: { spread: 2, color: FOCUS_COLOR },
        borderColor: surface.border,
        wrapperBorderRadius: theme.radius.md,
      }),
    [theme, colorScheme, surface]
  );
}
