import { t } from '@microquant/model/core/i18n/locale';
import { forwardRef, useState, type ReactNode } from 'react';
import {
  defaultOptionsFilter,
  getParsedComboboxData,
  isOptionsGroup,
  Select,
  VisuallyHidden,
  type ComboboxParsedItem,
  type OptionsFilter,
  type SelectProps,
} from '@mantine/core';

/**
 * Mantine's searchable `Select` that says when its search matches nothing. Mantine's own closes its
 * list and says nothing then, while the field still reads as expanded. This one shows "No results"
 * in the list, or the `nothingFoundMessage` it's given, and says it from a visually hidden status
 * region beside the field, as the field keeps the focus while its list changes. A group the search
 * leaves empty goes from the list, so its heading doesn't stand over nothing.
 */
export const SearchableSelect = forwardRef<HTMLInputElement, SelectProps>(
  function SearchableSelect(
    {
      data,
      filter,
      limit,
      searchValue,
      defaultSearchValue,
      onSearchChange,
      onDropdownOpen,
      onDropdownClose,
      nothingFoundMessage,
      inputContainer,
      ...props
    },
    ref
  ) {
    const [ownSearch, setOwnSearch] = useState(defaultSearchValue ?? '');
    const search = searchValue ?? ownSearch;
    const [opened, setOpened] = useState(false);
    const message = nothingFoundMessage ?? t('No results');
    // Mantine types its default filter for any value, and returns the options it's given
    const keptFilter = withoutEmptyGroups(filter ?? (defaultOptionsFilter as OptionsFilter));
    const nothingFound = matchesNothing(getParsedComboboxData<string>(data), search, keptFilter, limit);
    const container = inputContainer ?? ((children: ReactNode) => children);
    return (
      <Select
        ref={ref}
        {...props}
        data={data}
        filter={keptFilter}
        limit={limit}
        searchable
        searchValue={searchValue}
        defaultSearchValue={defaultSearchValue}
        onSearchChange={(value) => {
          setOwnSearch(value);
          onSearchChange?.(value);
        }}
        onDropdownOpen={() => {
          setOpened(true);
          onDropdownOpen?.();
        }}
        onDropdownClose={() => {
          setOpened(false);
          onDropdownClose?.();
        }}
        nothingFoundMessage={message}
        inputContainer={(children) => (
          <>
            {container(children)}
            <VisuallyHidden role="status" data-testid="searchable-select-status">
              {nothingFound && opened ? (typeof message === 'string' ? message : t('No results')) : ''}
            </VisuallyHidden>
          </>
        )}
      />
    );
  }
);

/**
 * Whether the typed search leaves no option, as the select's list filters them. A search that is
 * an option's label, such as the chosen one's, which the field shows, leaves the list whole.
 */
export function matchesNothing(
  options: ComboboxParsedItem[],
  search: string,
  filter: OptionsFilter,
  limit?: number
): boolean {
  if (search.trim() === '') return false;
  const items = options.flatMap((option) => (isOptionsGroup(option) ? option.items : [option]));
  if (items.some((item) => item.label === search)) return false;
  return filter({ options, search, limit: limit ?? Infinity }).length === 0;
}

/** The filter, less the groups it leaves with no option. */
const withoutEmptyGroups =
  (filter: OptionsFilter): OptionsFilter =>
  (input) =>
    filter(input).filter((option) => !isOptionsGroup(option) || option.items.length > 0);
