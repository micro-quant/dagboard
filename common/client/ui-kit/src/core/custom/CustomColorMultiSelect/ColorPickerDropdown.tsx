import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ActionIcon,
  Button,
  ColorPicker,
  Divider,
  Group,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { throttle } from 'lodash-es';

import CustomIcon from '../CustomIcon.tsx';
import CustomTextInput from '../CustomTextInput.tsx';
import { generateRandomRGBA, isValidColor } from './colors.ts';

/**
 * The popover's content. It says which colour it's on, the list's or a new one. Then come the
 * picker and a text field for the colour, and the controls, each with its words in sight rather
 * than in a tooltip. Random color picks one, and, for a colour in the list, Move's arrows move it
 * left or right. Then Delete deletes it, and the action that keeps the colour comes last: Apply
 * for one in the list, Add color for a new one. Neither looks like saving, since the form's own
 * Save is what saves the appearance.
 */
export const ColorPickerDropdown = ({
  pickerColor,
  setPickerColor,
  handleAddColor,
  handleRemoveColor,
  handleEditColor,
  handleMoveColor,
  setColorToEditIdx,
  valuesLength,
  colorToEditIdx,
  editOrNew,
  canRemoveColor,
}: {
  pickerColor: string;
  setPickerColor: (color: string) => void;
  handleAddColor: (color: string) => void;
  /** Deletes the colour the picker is on, at its place in the list. */
  handleRemoveColor: () => void;
  handleEditColor: (color: string) => void;
  handleMoveColor: (from: number, to: number) => void;
  setColorToEditIdx: (idx: number) => void;
  colorToEditIdx: number | undefined;
  valuesLength: number;
  editOrNew: 'edit' | 'new';
  canRemoveColor: boolean;
}) => {
  // ** local state ** //
  const [colorTextInput, setColorTextInput] = useState<string>(pickerColor);
  const throttledSetPickerColor = useRef(
    throttle((color: string) => setPickerColor(color), 150)
  );
  const moveLabel = useId();

  // ** local vars ** //
  // The colour in the list that the picker is on, by its place, or none for a new one
  const editing =
    editOrNew === 'edit' && colorToEditIdx !== undefined
      ? colorToEditIdx
      : undefined;

  // ** handlers ** //
  const validateTextInput = () => {
    if (isValidColor(colorTextInput)) {
      setPickerColor(colorTextInput);
    } else {
      setColorTextInput(pickerColor);
    }
  };

  const move = (from: number, to: number) => {
    handleMoveColor(from, to);
    setColorToEditIdx(to);
  };

  // ** effects ** //
  useEffect(() => {
    setColorTextInput(pickerColor);
  }, [pickerColor]);

  // A drag's last colour waits for the throttle: a dropdown that closes before then sets nothing
  useEffect(() => {
    const throttled = throttledSetPickerColor.current;
    return () => throttled.cancel();
  }, []);

  return (
    <Stack gap="sm">
      <Text size="sm" fw={500} data-picker-caption>
        {editing === undefined
          ? t('New color')
          : t('Color {position} of {count}', {
              position: editing + 1,
              count: valuesLength,
            })}
      </Text>

      <ColorPicker
        onChange={(color) => throttledSetPickerColor.current(color)}
        value={pickerColor}
        format="rgba"
      />

      <CustomTextInput
        key={pickerColor}
        value={colorTextInput}
        onChange={(e) => setColorTextInput(e.target.value)}
        onBlur={validateTextInput}
      />

      <Group gap="xs" justify="space-between">
        <Button
          size="xs"
          variant="default"
          leftSection={<CustomIcon icon="tabler:arrows-random" size="sm" />}
          onClick={() => setPickerColor(generateRandomRGBA())}
        >
          {t('Random color')}
        </Button>

        {editing !== undefined && (
          // Its arrows' caption, in sight, names the group for a screen reader too
          <Group gap={4} wrap="nowrap" role="group" aria-labelledby={moveLabel}>
            <Text id={moveLabel} size="xs" c="dimmed" mr={2}>
              {t('Move')}
            </Text>
            <Tooltip label={t('Move color left')}>
              <ActionIcon
                variant="default"
                disabled={editing === 0}
                onClick={() => move(editing, editing - 1)}
                aria-label={t('Move color left')}
              >
                <CustomIcon icon="tabler:arrow-left" size="sm" />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={t('Move color right')}>
              <ActionIcon
                variant="default"
                disabled={editing === valuesLength - 1}
                onClick={() => move(editing, editing + 1)}
                aria-label={t('Move color right')}
              >
                <CustomIcon icon="tabler:arrow-right" size="sm" />
              </ActionIcon>
            </Tooltip>
          </Group>
        )}
      </Group>

      <Divider />

      <Group gap="xs" justify="space-between" wrap="nowrap">
        {editing !== undefined && canRemoveColor ? (
          <Button
            size="xs"
            variant="subtle"
            color="red"
            leftSection={<CustomIcon icon="tabler:trash" size="sm" />}
            onClick={handleRemoveColor}
            aria-label={t('Delete color')}
          >
            {t('Delete')}
          </Button>
        ) : (
          <span />
        )}

        {editing === undefined ? (
          <Button
            size="xs"
            leftSection={<CustomIcon icon="tabler:plus" size="sm" />}
            onClick={() => {
              if (pickerColor) handleAddColor(pickerColor);
            }}
          >
            {t('Add color')}
          </Button>
        ) : (
          <Button
            size="xs"
            leftSection={<CustomIcon icon="tabler:check" size="sm" />}
            onClick={() => {
              if (pickerColor) handleEditColor(pickerColor);
            }}
          >
            {t('Apply')}
          </Button>
        )}
      </Group>
    </Stack>
  );
};
