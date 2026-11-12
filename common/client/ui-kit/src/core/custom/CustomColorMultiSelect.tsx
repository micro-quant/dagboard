import { useEffect, useRef, useState, type FocusEvent, type JSX, type ReactNode } from 'react';
import { Box, Input, Popover } from '@mantine/core';
import { useClickOutside } from '@mantine/hooks';

import { CustomGroup } from './CustomGroup.tsx';
import { ColorBadge } from './CustomColorMultiSelect/ColorBadge.tsx';
import { ColorInputRightSection } from './CustomColorMultiSelect/ColorInputRightSection.tsx';
import { ColorPickerDropdown } from './CustomColorMultiSelect/ColorPickerDropdown.tsx';
import { DEFAULT_PICKER_COLOR } from './CustomColorMultiSelect/colors.ts';

interface Props {
  onBlur?: () => void;
  label?: ReactNode;
  error?: string | null;
  disabled?: boolean;
  max?: number;
  min?: number;
  readOnly?: boolean;
  'data-autofocus'?: boolean;
}

interface ControlledProps extends Props {
  value: string[];
  onChange: (colors: string[]) => void;
}

interface UncontrolledProps extends Props {
  defaultValue: string[];
}

function isControlled(props: Props): props is ControlledProps {
  return 'value' in props;
}

function isUncontrolled(props: Props): props is UncontrolledProps {
  return 'defaultValue' in props;
}

export function CustomColorMultiSelect(props: ControlledProps): JSX.Element;
export function CustomColorMultiSelect(props: UncontrolledProps): JSX.Element;
export function CustomColorMultiSelect(
  props: ControlledProps | UncontrolledProps
) {
  // ** props ** //
  const {
    onBlur,
    label,
    error,
    disabled,
    max,
    min,
    readOnly = false,
    'data-autofocus': dataAutofocus = false,
  } = props;

  // ** local state ** //
  const [uncontrolledValue, setUncontrolledValue] = useState<string[]>(
    isUncontrolled(props) ? props.defaultValue : []
  );
  const [editOrNew, setEditOrNew] = useState<'edit' | 'new'>('new');
  const [colorToEditIdx, setColorToEditIdx] = useState<number | undefined>();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [pickerColor, setPickerColor] = useState<string | undefined>(
    DEFAULT_PICKER_COLOR
  );
  const ref = useClickOutside(() => handleClosePopover());
  // The swatches and the plus button, which the focus goes back to as the picker closes
  const field = useRef<HTMLDivElement>(null);
  // The swatch the picker was open on, by its place, or the plus button, while the picker closes
  const refocus = useRef<number | 'add' | null>(null);

  // ** local vars ** //
  const values = isControlled(props) ? props.value : uncontrolledValue;
  const setter = isControlled(props) ? props.onChange : setUncontrolledValue;
  const canAddNewColor = !max || values.length < max;
  const canRemoveColor = !min || values.length > min;

  // ** handlers ** //
  const handleMoveColor = (from: number, to: number) => {
    if (readOnly) return;

    const newColors = [...values];
    const [removed] = newColors.splice(from, 1);
    newColors.splice(to, 0, removed!);
    setter(newColors);
  };

  const handleClosePopover = () => {
    if (popoverOpen) refocus.current = colorToEditIdx ?? 'add';
    setPopoverOpen(false);
    setColorToEditIdx(undefined);
  };

  const handleAddColor = (color: string) => {
    if (readOnly) return;

    const newColors = [...values, color];
    if (
      (max !== undefined && newColors.length > max) ||
      (min !== undefined && newColors.length < min)
    ) {
      return;
    }
    handleClosePopover();
    setter(newColors);
  };

  const handleEditColor = (color: string) => {
    if (readOnly) return;

    handleClosePopover();
    setter(
      values.map((c, i) => {
        if (i === colorToEditIdx) {
          return color;
        }
        return c;
      })
    );
  };

  // By its place, not its value: the picker may show another colour by now, and the list may have
  // the same colour twice
  const handleRemoveColor = () => {
    if (readOnly || colorToEditIdx === undefined) return;

    const newColors = values.filter((_, i) => i !== colorToEditIdx);

    if (
      (max !== undefined && newColors.length > max) ||
      (min !== undefined && newColors.length < min)
    ) {
      return;
    }

    handleClosePopover();
    setter(newColors);
  };

  // The picker's button that closed it goes with it: the focus goes back to the swatch at the
  // place edited, or to the last one where it was deleted, or to the plus button, else the last
  // swatch, as an add can leave no room for another. Only while the focus is in the closing picker
  // or lost, not after a click elsewhere took it.
  useEffect(() => {
    const at = refocus.current;
    if (popoverOpen || at === null) return;
    refocus.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && !ref.current?.contains(active)) return;
    const swatches = [
      ...(field.current?.querySelectorAll<HTMLElement>('[data-color-swatch]') ?? []),
    ];
    const plus = field.current?.querySelector<HTMLElement>('[data-add-color]');
    const target =
      at === 'add'
        ? (plus ?? swatches[swatches.length - 1])
        : (swatches[Math.min(at, swatches.length - 1)] ?? plus);
    target?.focus();
  });

  // A Mantine dialog around the field closes on Escape from a listener on the window, ahead of
  // the picker's, unless the key's target carries data-mantine-stop-propagation: each control in
  // the picker carries it as it takes the focus, so Escape closes the picker only
  const markStopsEscape = (event: FocusEvent<HTMLDivElement>) => {
    event.target.setAttribute('data-mantine-stop-propagation', 'true');
  };

  const handleAddNewColor = () => {
    if (readOnly) return;

    setEditOrNew('new');
    setPopoverOpen(true);
    setPickerColor(DEFAULT_PICKER_COLOR);
    setColorToEditIdx(undefined);
  };

  return (
    <Input.Wrapper
      label={label}
      error={error}
      id={`color-input-${label}`}
      sx={() => ({
        '& .mantine-InputWrapper-label': {
          display: 'flex',
          alignItems: 'center',
        },
      })}
      labelElement="div"
    >
      <Popover
        opened={popoverOpen}
        // Escape closes the picker, with the list as it was
        onChange={(opened) => {
          if (!opened) handleClosePopover();
        }}
        position="bottom-start"
        trapFocus
      >
        <Popover.Target>
          <Input<'div'>
            component="div"
            multiline
            style={{
              overflow: 'hidden',
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              canAddNewColor && handleAddNewColor();
            }}
            onBlur={() => {
              onBlur?.();
            }}
            disabled={disabled}
            error={error}
            id={`color-input-${label}`}
            sx={{
              '& .mantine-Input-input': {
                display: 'flex',
                alignItems: 'center',
                margin: 0,
                padding: '5.5px 8px',
              },
            }}
            {...(dataAutofocus ? { 'data-autofocus': true } : {})}
          >
            <CustomGroup
              ref={field}
              align="center"
              wrap="nowrap"
              justify="space-between"
              w="100%"
            >
              <CustomGroup spacing="xs" align="center">
                {values?.map((color, i) => (
                  <ColorBadge
                    key={color + i}
                    color={color}
                    index={i}
                    editing={popoverOpen && i === colorToEditIdx}
                    setPickerColor={setPickerColor}
                    setPopoverOpen={setPopoverOpen}
                    setEditOrNew={setEditOrNew}
                    setColorToEditIdx={setColorToEditIdx}
                    readOnly={readOnly}
                  />
                ))}
              </CustomGroup>

              {!readOnly && (
                <ColorInputRightSection
                  handleAddNewColor={handleAddNewColor}
                  canAddNewColor={canAddNewColor}
                />
              )}
            </CustomGroup>
          </Input>
        </Popover.Target>
        <Popover.Dropdown onFocus={markStopsEscape}>
          <Box ref={ref}>
            <ColorPickerDropdown
              pickerColor={pickerColor || ''}
              setPickerColor={setPickerColor}
              handleAddColor={handleAddColor}
              handleRemoveColor={handleRemoveColor}
              handleEditColor={handleEditColor}
              handleMoveColor={handleMoveColor}
              setColorToEditIdx={setColorToEditIdx}
              colorToEditIdx={colorToEditIdx}
              valuesLength={values.length}
              editOrNew={editOrNew}
              canRemoveColor={canRemoveColor}
            />
          </Box>
        </Popover.Dropdown>
      </Popover>
    </Input.Wrapper>
  );
}
