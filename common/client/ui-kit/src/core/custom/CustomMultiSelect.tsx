import { t } from '@microquant/model/core/i18n/locale';
import {
  forwardRef,
  useEffect,
  useState,
  type ClipboardEvent,
  type ReactNode,
} from 'react';
import {
  CheckIcon,
  CloseButton,
  Combobox,
  Pill,
  PillsInput,
  ScrollArea,
  VisuallyHidden,
  useCombobox,
  type ComboboxItem,
  type ComboboxProps,
  type PillsInputProps,
} from '@mantine/core';
import { useUncontrolled } from '@mantine/hooks';

import { CustomGroup } from './CustomGroup.tsx';

export type CustomComboboxItem = ComboboxItem & {
  description?: string;
  rightSection?: ReactNode;
  /** CustomSelect lists consecutive items of a group under its name */
  group?: string;
} & ({ leftSection?: ReactNode } | { icon?: ReactNode });

export interface CustomMultiSelectProps {
  value?: string[];
  onChange?: (value: string[]) => void;
  /** Called when the input loses focus, so forms can validate the value */
  onBlur?: () => void;
  data?: (string | CustomComboboxItem)[];
  onCreate?: (value: (string | CustomComboboxItem)[]) => void;
  label?: ReactNode;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  creatable?: boolean;
  error?: string | null;
  allowNonUnique?: boolean;
  variant?: 'default' | 'unstyled' | 'filled';
  'data-tour'?: string;
  inputProps?: PillsInputProps;
  rightSection?: ReactNode;
  comboboxProps?: ComboboxProps;
  readOnly?: boolean;
  'data-autofocus'?: boolean;
  inputFilterRegex?: RegExp;
  /** Whether Create may add the text typed, such as only a number in a list of numbers */
  canCreate?: (text: string) => boolean;
}

const isCustomComboboxItem = (
  item: string | CustomComboboxItem
): item is CustomComboboxItem =>
  typeof item === 'object' && item !== null && 'label' in item;

export const CustomMultiSelect = forwardRef<
  HTMLInputElement,
  CustomMultiSelectProps
>(
  (
    {
      data: initData,
      onCreate: initOnCreate,
      value: initValue,
      onChange: initOnChange,
      onBlur,
      creatable,
      label,
      placeholder,
      disabled,
      required,
      error,
      variant,
      allowNonUnique,
      inputProps,
      'data-tour': dataTour,
      rightSection,
      comboboxProps,
      readOnly,
      'data-autofocus': dataAutofocus = false,
      inputFilterRegex,
      canCreate,
    },
    ref
  ) => {
    // ** global state **
    const combobox = useCombobox({
      onDropdownClose: () => combobox.resetSelectedOption(),
      onDropdownOpen: () => combobox.updateSelectedOptionIndex('active'),
    });

    // ** local state ** //
    const [search, setSearch] = useState('');
    const [_data, setData] = useUncontrolled<(string | CustomComboboxItem)[]>({
      value: initData,
      defaultValue: [],
      onChange: initOnCreate,
    });
    const [_value, setValue] = useUncontrolled<string[]>({
      value: initValue,
      defaultValue: [],
      onChange: initOnChange,
    });

    // ** local vars ** //
    // What Create adds: the text typed, without the spaces around it
    const created = search.trim();
    const exactOptionMatch = _data.some((item) =>
      isCustomComboboxItem(item)
        ? item.label.toLowerCase() === created.toLowerCase()
        : item.toLowerCase() === created.toLowerCase()
    );

    const creatableText = canCreate?.(created) ?? true;

    // ** handlers ** //
    const handleValueSelect = (val: string) => {
      setSearch('');

      if (val === '$create') {
        // A value picked already, or one offered already, isn't created again
        if (created === '' || _value.includes(created) || !creatableText)
          return;
        const offered = _data.some((item) =>
          isCustomComboboxItem(item) ? item.value === created : item === created
        );
        if (!offered) setData([..._data, { label: created, value: created }]);
        setValue([..._value, created]);
      } else {
        if (allowNonUnique) {
          setValue([..._value, val]);
        } else {
          setValue(
            _value.includes(val)
              ? _value.filter((v) => v !== val)
              : [..._value, val]
          );
        }
      }
    };

    // A paste of several lines or cells, such as a column copied from a spreadsheet, is one
    // value each: the single-line field would join them with spaces, or, keeping only the
    // characters a list of numbers takes, into one number. Each picks the option it names, or is
    // created where the list creates values; a comma stays in a value, which text may hold.
    const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
      const text = event.clipboardData.getData('text/plain');
      if (readOnly || !/[\r\n\t]/.test(text.trim())) return;
      event.preventDefault();
      const added: string[] = [];
      const offered: CustomComboboxItem[] = [];
      for (const line of text.split(/[\r\n\t]+/)) {
        const kept = inputFilterRegex
          ? line
              .split('')
              .filter((ch) => inputFilterRegex.test(ch))
              .join('')
          : line;
        const item = kept.trim();
        if (item === '') continue;
        // The option whose label is the line as it is, else the one whose value is, else one
        // whose label is the line whatever the case: of two options that differ only in case,
        // such as Close and close, each line picks its own. The label comes first, as it is what
        // the list and the pills show, so it is what a line copied from them holds.
        const option =
          _data.find((it) => (isCustomComboboxItem(it) ? it.label : it) === item) ??
          _data.find((it) => isCustomComboboxItem(it) && it.value === item) ??
          _data.find(
            (it) =>
              (isCustomComboboxItem(it) ? it.label : it).toLowerCase() === item.toLowerCase()
          );
        let picked: string | undefined;
        if (option !== undefined) {
          picked = isCustomComboboxItem(option) ? option.value : option;
        } else if (creatable && (canCreate?.(item) ?? true)) {
          picked = item;
          if (!offered.some(({ value }) => value === item)) {
            offered.push({ label: item, value: item });
          }
        }
        if (picked === undefined) continue;
        if (!allowNonUnique && (_value.includes(picked) || added.includes(picked))) {
          continue;
        }
        added.push(picked);
      }
      setSearch('');
      if (offered.length > 0) setData([..._data, ...offered]);
      if (added.length > 0) setValue([..._value, ...added]);
    };

    const handleValueRemove = (val: string, valIdx: number) => {
      const newValue = _value.filter((v, i) => v !== val || i !== valIdx);

      setValue(newValue);
    };

    const options = [...new Set(_data)]
      .filter((item) =>
        isCustomComboboxItem(item)
          ? item.label.toLowerCase().includes(search.toLowerCase().trim())
          : item.toLowerCase().includes(search.toLowerCase().trim())
      )
      .map((item) => {
        const { value, label } = isCustomComboboxItem(item)
          ? item
          : { value: item, label: item };

        const left = !isCustomComboboxItem(item)
          ? undefined
          : 'leftSection' in item
            ? item.leftSection
            : 'icon' in item
              ? item.icon
              : undefined;
        return (
          <Combobox.Option
            value={value}
            key={value}
            active={_value.includes(value)}
            disabled={disabled}
          >
            <CustomGroup gap="sm" justify="space-between" clamped>
              <CustomGroup>
                {left}

                <span>{label}</span>
              </CustomGroup>

              {_value.includes(value) ? (
                <CheckIcon size={12} style={{ marginRight: '8px' }} />
              ) : null}
            </CustomGroup>
          </Combobox.Option>
        );
      });

    useEffect(() => {
      // we need to wait for options to render before we can select first one
      combobox.selectFirstOption();
    }, [search]);

    // What the list says when the typed search finds nothing to pick or to create: a screen reader
    // hears it from the status region below the field, as the field keeps the focus while its list
    // changes
    const nothingFound =
      options.length === 0 && created !== '' && !(creatable && creatableText);

    return (
      <Combobox
        {...comboboxProps}
        store={combobox}
        onOptionSubmit={handleValueSelect}
      >
        <Combobox.DropdownTarget>
          <PillsInput
            {...inputProps}
            data-tour={dataTour}
            onClick={() => {
              if (readOnly) return;

              combobox.openDropdown();
            }}
            error={error}
            label={label}
            disabled={disabled}
            withAsterisk={required}
            variant={variant}
            rightSection={
              disabled ? undefined : rightSection ? (
                rightSection
              ) : _value !== null && !readOnly ? (
                <CloseButton
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setValue([]);
                    setSearch('');
                  }}
                  aria-label={t('Clear value')}
                />
              ) : (
                <Combobox.Chevron />
              )
            }
            rightSectionPointerEvents={_value !== null ? 'auto' : 'none'}
          >
            <Pill.Group>
              {_value.map((val, i) => {
                const valDataMatch = _data.find((item) =>
                  isCustomComboboxItem(item) ? item.value === val : item === val
                );
                let valLabel;
                switch (typeof valDataMatch) {
                  case 'object':
                    valLabel = valDataMatch.label;
                    break;
                  case 'string':
                    valLabel = valDataMatch;
                    break;
                  default:
                    valLabel = val;
                }

                return (
                  <Pill
                    key={val + i}
                    withRemoveButton={!readOnly}
                    onRemove={() => handleValueRemove(val, i)}
                    disabled={disabled}
                  >
                    {valLabel}
                  </Pill>
                );
              })}

              {/* A combobox, whose aria-expanded says whether its list is open */}
              <Combobox.EventsTarget withExpandedAttribute>
                <PillsInput.Field
                  pointer={!readOnly}
                  ref={ref}
                  value={search}
                  placeholder={placeholder}
                  onFocus={() => {
                    if (readOnly) return;

                    combobox.openDropdown();
                  }}
                  onBlur={() => {
                    if (readOnly) return;

                    combobox.closeDropdown();
                    onBlur?.();
                  }}
                  onChange={(event) => {
                    if (readOnly) return;

                    let next = event.currentTarget.value;

                    // Filter out disallowed characters
                    if (inputFilterRegex) {
                      next = next
                        .split('')
                        .filter((ch) => inputFilterRegex.test(ch))
                        .join('');
                    }

                    combobox.updateSelectedOptionIndex();
                    setSearch(next);
                  }}
                  onPaste={handlePaste}
                  readOnly={readOnly}
                  {...(dataAutofocus ? { 'data-autofocus': true } : {})}
                />
              </Combobox.EventsTarget>
            </Pill.Group>
          </PillsInput>
        </Combobox.DropdownTarget>

        {(search || _data.length > 0) && (
          <Combobox.Dropdown>
            <Combobox.Options>
              <ScrollArea.Autosize type="scroll" mah={300}>
                {options}

                {nothingFound && (
                  <Combobox.Option disabled value="no-result">
                    {t('No results')}
                  </Combobox.Option>
                )}

                {!exactOptionMatch &&
                  created.length > 0 &&
                  creatable &&
                  creatableText && (
                  <Combobox.Option value="$create">
                    {t('+ Create {search}', { search: created })}
                  </Combobox.Option>
                )}
              </ScrollArea.Autosize>
            </Combobox.Options>
          </Combobox.Dropdown>
        )}
        <VisuallyHidden role="status" data-testid="custom-multi-select-status">
          {nothingFound && combobox.dropdownOpened ? t('No results') : ''}
        </VisuallyHidden>
      </Combobox>
    );
  }
);
CustomMultiSelect.displayName = 'CustomMultiSelect';
