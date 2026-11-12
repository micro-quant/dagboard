import { t } from '@microquant/model/core/i18n/locale';
import { Badge } from '@mantine/core';

import { cv } from '../../utils/constants.ts';

/**
 * One colour in the input, as a swatch. In a list that can change, it's a button named after its
 * colour, so the keyboard reaches it too, and pressing it opens the picker on it. While the picker
 * is on it, it's marked, by an outline in sight and as the list's current item for a screen reader,
 * by its place, so that only one of two swatches of the same colour is.
 */
export const ColorBadge = ({
  color,
  editing,
  index,
  readOnly,
  setPickerColor,
  setPopoverOpen,
  setEditOrNew,
  setColorToEditIdx,
}: {
  color: string;
  /** Whether the picker is on this swatch. */
  editing: boolean;
  index: number;
  readOnly: boolean;
  setPickerColor: (color: string) => void;
  setPopoverOpen: (isOpen: boolean) => void;
  setEditOrNew: (editOrNew: 'edit' | 'new') => void;
  setColorToEditIdx: (idx: number) => void;
}) => {
  return (
    <Badge
      {...(readOnly
        ? {}
        : {
            component: 'button' as const,
            type: 'button' as const,
            'aria-label': t('Edit color {color}', { color }),
            // The app's focus ring, over the outline that marks the colour being edited
            className: 'mantine-focus-auto',
          })}
      data-color-swatch
      {...(editing ? { 'aria-current': true, 'data-editing': true } : {})}
      onClick={() => {
        if (readOnly) return;

        setPickerColor(color);
        setPopoverOpen(true);
        setEditOrNew('edit');
        setColorToEditIdx(index);
      }}
      sx={(theme, u) => {
        return {
          outline: editing ? `2px solid ${cv.primary}` : 'none',
          outlineOffset: '2px',
          display: 'flex',
          justifyContent: 'center',
          background: color,
          width: '30px',
          [u.dark]: {
            color: theme.colors.dark[0],
            border: `0.0625rem solid ${theme.colors.dark[3]}`,
          },
          [u.light]: {
            color: theme.black,
            border: `0.0625rem solid ${theme.colors.gray[4]}`,
          },
          height: '22px',
          fontSize: '0.75rem',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          fontWeight: 300,
          lineHeight: 1.55,
          textTransform: 'none',
          borderRadius: `${theme.radius.sm}!important`,
          padding: 0,
          cursor: readOnly ? undefined : 'pointer',
          pointerEvents: 'auto',

          paddingLeft: 'calc(0.75rem / 1.5)',
          '& .mantine-Badge-rightSection': {
            display: 'flex',
            alignItems: 'center',
          },
        };
      }}
    />
  );
};
