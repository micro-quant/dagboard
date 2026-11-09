import { Stack, Table, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { t } from '@microquant/model/core/i18n/locale';

import { KEYS_HELP_KEY, tabFocusKey } from '../../functions/components/editor/tabFocusKey.ts';
import {
  useShellSlotsIfAny,
  type KeyboardShortcut,
} from '../layouts/main-layout/ShellSlots.tsx';
import { NARROW } from '../layouts/main-layout/drawers/drawer-store.ts';

/**
 * The keys of the pages every edition has: Save and Run in the brick editor, the key that lets Tab
 * leave its code editor and the one that lists its keys, Save in a dagboard's Edit, and Tab
 * between a dagboard's tabs. This dialog is the only place that shows them.
 */
export const PAGE_SHORTCUTS: KeyboardShortcut[] = [
  {
    get pages() {
      return t('Dagboards, bricks');
    },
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
      return t('Bricks');
    },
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
      return t('Bricks');
    },
    get shortcut() {
      return tabFocusKey();
    },
    get action() {
      return t('Tab leaves the code editor');
    },
    get description() {
      return t('Makes Tab move the focus out of the code editor, rather than indent, until you press it again.');
    },
  },
  {
    get pages() {
      return t('Bricks');
    },
    shortcut: KEYS_HELP_KEY,
    get action() {
      return t('Code editor keys');
    },
    get description() {
      return t("Lists the code editor's keys, such as F8, which goes to the next problem in the code.");
    },
  },
  {
    get pages() {
      return t('Dagboards');
    },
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

/**
 * The edition's keyboard shortcuts, as its shell slots name them: a table, or on a phone, where
 * four columns don't fit in every language, a list of each key with its action and description.
 */
export default function KeyboardShortcutsModal() {
  // ** global state ** //
  const { shortcuts = SPOTLIGHT_SHORTCUTS } = useShellSlotsIfAny();
  const narrow =
    useMediaQuery(NARROW, false, { getInitialValueInEffect: false }) ?? false;

  if (narrow) {
    return (
      <Stack component="ul" gap="md" m={0} p={0} style={{ listStyle: 'none' }}>
        {shortcuts.map((element, idx) => (
          <Stack component="li" key={idx} gap={2}>
            <Text>
              <Text span fw={600}>
                {element.shortcut}
              </Text>
              {' · '}
              {element.action}
            </Text>
            <Text size="sm">{element.description}</Text>
            <Text size="sm" c="dimmed">
              {t('Pages: {pages}', { pages: element.pages })}
            </Text>
          </Stack>
        ))}
      </Stack>
    );
  }

  return (
    <Table striped>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{t('Page(s)')}</Table.Th>
          <Table.Th>{t('Shortcut')}</Table.Th>
          <Table.Th>{t('Action')}</Table.Th>
          <Table.Th>{t('Description')}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {shortcuts.map((element, idx) => (
          <Table.Tr key={idx}>
            <Table.Td>{element.pages}</Table.Td>
            <Table.Td>{element.shortcut}</Table.Td>
            <Table.Td>{element.action}</Table.Td>
            <Table.Td>{element.description}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
