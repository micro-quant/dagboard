import { t } from '@microquant/model/core/i18n/locale';
import {
  forwardRef,
  useCallback,
  useState,
  type FocusEventHandler,
  type ReactNode,
} from 'react';
import {
  Box,
  CloseButton,
  Combobox,
  InputBase,
  ScrollArea,
  Stack,
  Text,
  useCombobox,
  VisuallyHidden,
  type InputBaseProps,
} from '@mantine/core';

import { CustomGroup } from './CustomGroup.tsx';
import CustomIconWrapper from './CustomIcon.tsx';
import type { CustomComboboxItem } from './CustomMultiSelect.tsx';

interface CustomSelectProps extends InputBaseProps {
  value?: string | null;
  placeholder?: string;
  preventDeselect?: boolean;
  data: CustomComboboxItem[];
  creatable?: boolean;
  withoutPortal?: boolean;
  readOnly?: boolean;
  onChange?(value: string | null): void;
  onCreate?(value: string): void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  onFocus?: FocusEventHandler<HTMLInputElement>;
}

const CustomSelect = forwardRef<HTMLInputElement, CustomSelectProps>(
  (props, ref) => <CustomSelectContents ref={ref} {...props} />
);

/**
 * The items that the search finds: those whose label has it, and then, in each group, those whose
 * description has each of its words, such as a brick's doc, so that a brick is found by what it
 * does as well as by its name.
 */
export function matching(
  data: CustomComboboxItem[],
  search: string
): CustomComboboxItem[] {
  const typed = search.toLowerCase().trim();
  const words = typed.split(/\s+/).filter((word) => word !== '');
  const byLabel = (item: CustomComboboxItem) =>
    item.label.toLowerCase().includes(typed);
  const byDescription = (item: CustomComboboxItem) => {
    const description = item.description?.toLowerCase();
    return (
      description !== undefined &&
      words.length > 0 &&
      words.every((word) => description.includes(word))
    );
  };
  const found = data.filter((item) => byLabel(item) || byDescription(item));
  if (found.every(byLabel)) {
    return found;
  }
  // Each group stays where its first item is, with its items found by their label first
  const groups = [...new Set(found.map((item) => item.group))];
  const rank = (item: CustomComboboxItem) =>
    groups.indexOf(item.group) * 2 + (byLabel(item) ? 0 : 1);
  return found
    .map((item, at) => ({ item, at, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ item }) => item);
}

/** What an option shows of its description: its first paragraph, such as a docstring's summary. */
function summaryOf(description: string): string {
  return (description.trim().split(/\n\s*\n/)[0] ?? '').replace(/\s+/g, ' ');
}

/** An item's option: its label, with its description's summary under it, its own right section, and a check where it's picked. */
function optionOf(item: CustomComboboxItem, picked: boolean) {
  return (
    <Combobox.Option value={item.value} key={item.value}>
      <CustomGroup gap="sm" justify="space-between" clamped wrap="nowrap">
        {item.description ? (
          <Stack gap={0} miw={0}>
            {item.label}
            <Text
              size="xs"
              c="dimmed"
              lineClamp={2}
              data-testid="custom-select-option-description"
            >
              {summaryOf(item.description)}
            </Text>
          </Stack>
        ) : (
          item.label
        )}
        <Box>
          {item.rightSection && item.rightSection}
          {picked && (
            <CustomIconWrapper
              icon="tabler:check"
              size="sm"
              style={{ marginRight: '8px' }}
            />
          )}
        </Box>
      </CustomGroup>
    </Combobox.Option>
  );
}

/** The items in runs of consecutive items of the same group, which go under its name. */
function groupRuns(
  items: CustomComboboxItem[]
): { group?: string; items: CustomComboboxItem[] }[] {
  return items.reduce<{ group?: string; items: CustomComboboxItem[] }[]>(
    (all, item) => {
      const last = all.at(-1);
      if (last !== undefined && last.group === item.group) {
        last.items.push(item);
      } else {
        all.push({ group: item.group, items: [item] });
      }
      return all;
    },
    []
  );
}

/**
 * The field's right section: nothing while the field is disabled, the caller's own, a chevron where
 * the value can't be cleared or the field is read-only, and otherwise a button that clears the
 * value. Where the field is disabled or the value can't be cleared, the pointer goes through it.
 */
function rightSectionOf({
  disabled,
  custom,
  clearable,
  readOnly,
  onClear,
}: {
  disabled: boolean | undefined;
  custom: ReactNode;
  clearable: boolean;
  readOnly: boolean;
  onClear: () => void;
}): Pick<InputBaseProps, 'rightSection' | 'rightSectionPointerEvents'> {
  if (disabled) {
    return { rightSection: null, rightSectionPointerEvents: 'none' };
  }
  if (custom) {
    return { rightSection: custom, rightSectionPointerEvents: undefined };
  }
  if (!clearable) {
    return { rightSection: <Combobox.Chevron />, rightSectionPointerEvents: 'none' };
  }
  if (readOnly) {
    return { rightSection: <Combobox.Chevron />, rightSectionPointerEvents: undefined };
  }
  return {
    rightSection: (
      <CloseButton
        onClick={onClear}
        disabled={disabled}
        aria-label={t('Clear value')}
      ></CloseButton>
    ),
    rightSectionPointerEvents: undefined,
  };
}

/**
 * The select's value and the text in its field. With onChange, the value is the caller's, else the
 * select's own. A value that changes from outside shows its label in the field, in place of what
 * was typed.
 */
function useSelectValue(
  initValue: string | null | undefined,
  onChange: ((value: string | null) => void) | undefined,
  getLabel: (value: string | null | undefined) => string
) {
  // The select stays mounted as the value changes, so a pick leaves the focus on its input rather
  // than on the page
  const [uncontrolledValue, setUncontrolledValue] = useState<string | null>(
    initValue || null
  );
  const value = onChange ? initValue || null : uncontrolledValue;

  const setValue = onChange || setUncontrolledValue;
  const [search, setSearch] = useState(getLabel(initValue) || '');
  const [shownValue, setShownValue] = useState(initValue);
  if (shownValue !== initValue) {
    setShownValue(initValue);
    setUncontrolledValue(initValue || null);
    setSearch(getLabel(initValue) || '');
  }
  return { value, setValue, search, setSearch };
}

const CustomSelectContents = forwardRef<HTMLInputElement, CustomSelectProps>(
  (
    {
      value: initValue,
      onChange,
      data,
      onCreate,
      disabled,
      onBlur,
      onFocus,
      onKeyDown,
      creatable,
      preventDeselect = false,
      rightSection,
      withoutPortal = false,
      readOnly = false,
      ...props
    },
    ref
  ) => {
    const getLabel = useCallback(
      (value: string | null | undefined) =>
        (value ? data.find((item) => item.value === value)?.label : value) ||
        '',
      [data]
    );
    const combobox = useCombobox({
      onDropdownClose: () => combobox.resetSelectedOption(),
    });
    const { value, setValue, search, setSearch } = useSelectValue(
      initValue,
      onChange,
      getLabel
    );

    // What Create picks: the text typed, without the spaces around it, which isn't offered when an
    // option has it already, whatever its case (for CustomMultiSelect)
    const created = search.trim();
    const exactOptionMatch = data.some(
      (item) => item.label.toLowerCase() === created.toLowerCase()
    );
    const offersCreate = (onCreate !== undefined || creatable) && !exactOptionMatch;
    const filteredOptions =
      getLabel(value) === search && data.some((item) => item.label === search)
        ? data
        : matching(data, search);
    // What the list says when the typed search finds nothing to pick or to create: the list
    // would be empty otherwise, and a screen reader hears it from the status region below the
    // field, as the field keeps the focus while its list changes
    const nothingFound =
      filteredOptions.length === 0 && search.trim() !== '' && !offersCreate;
    const options = groupRuns(filteredOptions).map(({ group, items }, i) =>
      group === undefined ? (
        items.map((item) => optionOf(item, item.value === value))
      ) : (
        <Combobox.Group key={`${i}:${group}`} label={group}>
          {items.map((item) => optionOf(item, item.value === value))}
        </Combobox.Group>
      )
    );

    // An option picked, or Create, which picks the text typed and tells the caller
    const pick = (val: string) => {
      if (val === '$create') {
        if (created === '') return;
        setValue(created);
        setSearch(created);
        onCreate?.(created);
      } else {
        setValue(val);
        setSearch(getLabel(val));
      }

      combobox.closeDropdown();
    };

    return (
      <Combobox
        store={combobox}
        withinPortal={!withoutPortal}
        position="bottom"
        onOptionSubmit={pick}
      >
        {/* A combobox, whose aria-expanded says whether its list is open */}
        <Combobox.Target withExpandedAttribute>
          <InputBase
            ref={ref}
            {...props}
            {...rightSectionOf({
              disabled,
              custom: rightSection,
              clearable: !preventDeselect && value !== null,
              readOnly,
              onClear: () => {
                setValue(null);
                setSearch('');
              },
            })}
            value={search}
            onChange={(event) => {
              if (readOnly) return;

              combobox.openDropdown();
              combobox.updateSelectedOptionIndex();
              setSearch(event.currentTarget.value);
            }}
            onClick={() => {
              if (readOnly) return;

              combobox.openDropdown();
            }}
            onFocus={(event) => {
              if (readOnly) return;

              combobox.openDropdown();
              onFocus?.(event);
            }}
            onBlur={(event) => {
              if (readOnly) return;

              combobox.closeDropdown();
              setSearch(getLabel(value));
              onBlur?.(event);
            }}
            disabled={disabled}
            onKeyDown={onKeyDown}
            readOnly={readOnly}
          />
        </Combobox.Target>

        <Combobox.Dropdown>
          <Combobox.Options>
            <ScrollArea.Autosize
              type="scroll"
              mah={300}
              scrollbars="y"
              style={{ overflow: 'hidden' }}
            >
              {options}
              {offersCreate && created.length > 0 && (
                <Combobox.Option value="$create">
                  {t('+ Create {search}', { search: created })}
                </Combobox.Option>
              )}
              {nothingFound && <Combobox.Empty>{t('No results')}</Combobox.Empty>}
            </ScrollArea.Autosize>
          </Combobox.Options>
        </Combobox.Dropdown>
        <VisuallyHidden role="status" data-testid="custom-select-status">
          {nothingFound && combobox.dropdownOpened ? t('No results') : ''}
        </VisuallyHidden>
      </Combobox>
    );
  }
);
CustomSelect.displayName = 'CustomSelect';
CustomSelectContents.displayName = 'CustomSelectContents';
export default CustomSelect;
