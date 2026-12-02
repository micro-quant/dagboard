import { Fragment, useId, useState } from 'react';
import { Group, Kbd, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { editorKeys } from '../../functions/components/editor/EditorKeys.tsx';
import {
  useShellSlotsIfAny,
  type KeyboardShortcut,
  type ShortcutPlace,
} from '../layouts/main-layout/ShellSlots.tsx';
import { NARROW } from '../layouts/main-layout/drawers/drawer-store.ts';
import { shortcutKeys } from './shortcut-keys.ts';

/**
 * The keys of the pages every edition has: Save in a dagboard's Edit and in the brick editor, Revert
 * in a dagboard's Edit, Run in the brick editor, and Tab between a dagboard's tabs. The code editor's own keys, such as the
 * one that lets Tab leave it, are its list's (`editorKeys`), which the page shows as a group of
 * their own. This page is the only place that shows them.
 */
export const PAGE_SHORTCUTS: KeyboardShortcut[] = [
  {
    get pages() {
      return t('Dagboards, bricks');
    },
    places: ['dagboards', 'editor'],
    shortcut: '⌘ + S',
    get action() {
      return t('Save');
    },
    get description() {
      return t("Saves a dagboard's changes while Edit is on, or the brick open in the editor.");
    },
  },
  {
    get pages() {
      return t('Dagboards');
    },
    places: ['dagboards'],
    shortcut: '⌘ + Z',
    get action() {
      return t('Revert');
    },
    get description() {
      return t("Reverts a dagboard's last change while Edit is on. In a text field, it undoes the typing, as usual.");
    },
  },
  {
    get pages() {
      return t('Bricks');
    },
    places: ['editor'],
    shortcut: '⌘ + R',
    get action() {
      return t('Run');
    },
    get description() {
      return t('Runs the brick open in the editor on its inputs.');
    },
  },
  {
    get pages() {
      return t('Dagboards');
    },
    places: ['dagboards'],
    shortcut: 'Tab',
    get action() {
      return t('Next tab');
    },
    get description() {
      return t("Goes to a dagboard's next tab, when it has more than one and nothing on the page has the focus. Otherwise Tab moves the focus, as usual.");
    },
  },
];

// Studio's, for an edition that names none
const SPOTLIGHT_SHORTCUTS: KeyboardShortcut[] = [
  {
    get pages() {
      return t('All');
    },
    places: ['everywhere'],
    shortcut: '⌘ + K',
    get action() {
      return t('Open Spotlight');
    },
    get description() {
      return t('Open the Spotlight search bar.');
    },
  },
  {
    get pages() {
      return t('All');
    },
    places: ['assistant'],
    shortcut: '⌘ + I',
    get action() {
      return t('Open the assistant');
    },
    get description() {
      return t("Open or close the assistant's sidebar.");
    },
  },
  ...PAGE_SHORTCUTS,
];

/** A group's heading, for each place a shortcut works in, in the page's order. */
const PLACES: { place: ShortcutPlace; title: () => string }[] = [
  { place: 'everywhere', title: () => t('Everywhere') },
  { place: 'dagboards', title: () => t('Dagboards') },
  { place: 'editor', title: () => t('Brick editor') },
  { place: 'assistant', title: () => t('Assistant') },
];

/** A shortcut as the page shows it: its keys, what it does, and a line on it where it has one. */
interface Row {
  shortcut: string;
  action: string;
  description?: string;
}

interface ShortcutGroup {
  id: string;
  title: string;
  rows: Row[];
}

/**
 * The page's groups, in order: each place's, then one for each `pages` of the shortcuts that name
 * no place, as an edition's own may not, and last the code editor's own keys, which the list of
 * its keys in the editor names too. A shortcut that works in several places is in each of their
 * groups.
 */
export function shortcutGroups(shortcuts: KeyboardShortcut[]): ShortcutGroup[] {
  const groups: ShortcutGroup[] = PLACES.map(({ place, title }) => ({
    id: place,
    title: title(),
    rows: shortcuts.filter(({ places }) => places?.includes(place)),
  }));
  for (const shortcut of shortcuts.filter(({ places }) => places === undefined || places.length === 0)) {
    let group = groups.find(({ id }) => id === `pages:${shortcut.pages}`);
    if (group === undefined) {
      group = { id: `pages:${shortcut.pages}`, title: shortcut.pages, rows: [] };
      groups.push(group);
    }
    group.rows.push(shortcut);
  }
  groups.push({
    id: 'code-editor',
    title: t('Code editor'),
    rows: editorKeys().map(({ key, action }) => ({ shortcut: key, action })),
  });
  return groups.filter(({ rows }) => rows.length > 0);
}

/** Whether `row` is one the filter finds: `query`'s words, each in its action, its line or its keys. */
export function matches(row: Row, query: string): boolean {
  const text = [row.action, row.description ?? '', row.shortcut, shortcutKeys(row.shortcut).join(' + ')]
    .join(' ')
    .toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '')
    .every((word) => text.includes(word));
}

/** A shortcut's keys, each as a key cap, as this computer names it, joined by + as the page writes them. */
function Keys({ shortcut }: { shortcut: string }) {
  const keys = shortcutKeys(shortcut);
  return (
    <Text component="span" size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }} data-shortcut-keys>
      {keys.map((key, index) => (
        <Fragment key={index}>
          {index > 0 && ' + '}
          <Kbd size="sm">{key}</Kbd>
        </Fragment>
      ))}
    </Text>
  );
}

/** What a shortcut does, and its line under it. */
function Action({ row }: { row: Row }) {
  return (
    <Stack gap={2}>
      <Text fw={600} data-shortcut-action>
        {row.action}
      </Text>
      {row.description !== undefined && (
        <Text size="sm" c="dimmed">
          {row.description}
        </Text>
      )}
    </Stack>
  );
}

/**
 * The edition's keyboard shortcuts, as its shell slots name them, with the code editor's own keys:
 * a box that finds one by what it does or its keys, and a group under a heading for each place
 * they work in. Each group is a table of what a key does and its key caps, as this computer names
 * the keys, or on a phone, where two columns don't fit in every language, a list of each key with
 * its action and line.
 */
export default function KeyboardShortcutsModal() {
  // ** global state ** //
  const { shortcuts = SPOTLIGHT_SHORTCUTS } = useShellSlotsIfAny();
  const narrow =
    useMediaQuery(NARROW, false, { getInitialValueInEffect: false }) ?? false;

  // ** local state ** //
  const [query, setQuery] = useState('');
  const id = useId();

  // ** local vars ** //
  const groups = shortcutGroups(shortcuts)
    .map((group) => ({ ...group, rows: group.rows.filter((row) => matches(row, query)) }))
    .filter(({ rows }) => rows.length > 0);

  return (
    <Stack gap="xl">
      <TextInput
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        placeholder={t('Find a shortcut')}
        aria-label={t('Find a shortcut')}
        leftSection={<CustomIcon icon="tabler:search" />}
        type="search"
        maw={420}
        data-testid="shortcuts-filter"
      />
      {groups.length === 0 && (
        <Text c="dimmed" role="status">
          {t('No shortcut matches "{query}".', { query: query.trim() })}
        </Text>
      )}
      {groups.map((group) => {
        const heading = `${id}-${group.id}`;
        return (
          <Stack component="section" key={group.id} gap="xs" aria-labelledby={heading} data-shortcut-group={group.id}>
            <Title order={2} id={heading} fz={18}>
              {group.title}
            </Title>
            {narrow ? (
              <Stack component="ul" gap="md" m={0} p={0} style={{ listStyle: 'none' }}>
                {group.rows.map((row, index) => (
                  <Stack component="li" key={index} gap={4}>
                    <Group gap="xs" wrap="wrap">
                      <Keys shortcut={row.shortcut} />
                    </Group>
                    <Action row={row} />
                  </Stack>
                ))}
              </Stack>
            ) : (
              // Named by its group's heading, so it needs no row of headings of its own
              <Table verticalSpacing="sm" aria-labelledby={heading}>
                <Table.Tbody>
                  {group.rows.map((row, index) => (
                    <Table.Tr key={index}>
                      <Table.Td>
                        <Action row={row} />
                      </Table.Td>
                      <Table.Td w={1} style={{ textAlign: 'right', verticalAlign: 'top' }}>
                        <Keys shortcut={row.shortcut} />
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </Stack>
        );
      })}
    </Stack>
  );
}
