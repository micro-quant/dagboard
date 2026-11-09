import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState } from 'react';
import { ActionIcon, ColorPicker, Group, Stack, Tooltip } from '@mantine/core';
import { throttle } from 'lodash-es';

import CustomIcon from '../CustomIcon.tsx';
import CustomTextInput from '../CustomTextInput.tsx';
import { generateRandomRGBA, isValidColor } from './colors.ts';

/**
 * The popover's content: the picker and a text field for the colour, and the
 * buttons that pick a random colour, move the edited colour left or right,
 * delete it and save it.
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
  handleRemoveColor: (color: string) => void;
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

  // ** handlers ** //
  const validateTextInput = () => {
    if (isValidColor(colorTextInput)) {
      setPickerColor(colorTextInput);
    } else {
      setColorTextInput(pickerColor);
    }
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
    <Stack align="center">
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

      <Group wrap="nowrap" justify="space-between" w="100%">
        <Group>
          <Tooltip label={t('Random Color')}>
            <ActionIcon
              onClick={() => setPickerColor(generateRandomRGBA())}
              aria-label={t('Random Color')}
            >
              <CustomIcon icon="tabler:arrows-random" />
            </ActionIcon>
          </Tooltip>

          {colorToEditIdx !== undefined && (
            <Tooltip label={t('Move Color Left')}>
              <ActionIcon
                disabled={colorToEditIdx === 0}
                onClick={() => {
                  if (colorToEditIdx !== undefined) {
                    handleMoveColor(colorToEditIdx, colorToEditIdx - 1);
                    setColorToEditIdx(colorToEditIdx - 1);
                  }
                }}
                aria-label={t('Move Color Left')}
              >
                <CustomIcon icon="tabler:arrow-left" />
              </ActionIcon>
            </Tooltip>
          )}

          {colorToEditIdx !== undefined && (
            <Tooltip label={t('Move Color Right')}>
              <ActionIcon
                disabled={colorToEditIdx === valuesLength - 1}
                onClick={() => {
                  if (colorToEditIdx !== undefined) {
                    handleMoveColor(colorToEditIdx, colorToEditIdx + 1);
                    setColorToEditIdx(colorToEditIdx + 1);
                  }
                }}
                aria-label={t('Move Color Right')}
              >
                <CustomIcon icon="tabler:arrow-right" />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
        <Group>
          {canRemoveColor && (
            <Tooltip label={t('Delete Color')}>
              <ActionIcon
                onClick={() => {
                  if (pickerColor && canRemoveColor) {
                    handleRemoveColor(pickerColor);
                  }
                }}
                aria-label={t('Delete Color')}
              >
                <CustomIcon icon="tabler:trash" />
              </ActionIcon>
            </Tooltip>
          )}

          {editOrNew === 'new' ? (
            <Tooltip label={t('Add Color')}>
              <ActionIcon
                onClick={() => {
                  if (pickerColor) {
                    handleAddColor(pickerColor);
                  }
                }}
                aria-label={t('Add Color')}
              >
                <CustomIcon icon="tabler:device-floppy" />
              </ActionIcon>
            </Tooltip>
          ) : (
            <Tooltip label={t('Edit Color')}>
              <ActionIcon
                onClick={() => {
                  if (pickerColor) {
                    handleEditColor(pickerColor);
                  }
                }}
                aria-label={t('Edit Color')}
              >
                <CustomIcon icon="tabler:device-floppy" />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Group>
    </Stack>
  );
};
