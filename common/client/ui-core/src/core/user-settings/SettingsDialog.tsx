// The Settings dialog: the sections listed on the left, each with an icon and a
// one-line status, and the open one on the right. The edition's sections come first, from the
// shell's settingsSections, then the shared ones. On a phone it fills the screen, with the list
// first, then the section with a back button. openSettings() opens it at a section, or the first,
// as an address's ?settings=<id> does at start-up (openSettingsFromAddress).
// Elsewhere it keeps one height whatever the section, which scrolls inside, and the list is a tinted
// column headed Settings, where the open section is a white card. A section may ask first
// before the dialog closes or shows another, as the appearance editor does (settings-leave.ts). An
// earlier section's id opens the section it moved to (openSettings.ts), and an id that an edition's
// section names among its parts opens that section at the part, which the section gets as its `part`
// and the dialog scrolls to. The open section's title and the close button stay above its scrolling
// content, so the button stays in view. On a phone, the button pressed goes with the list or the
// section it was in, so the focus moves to the section's title as it opens, and back to the
// section's line in the list on Back.
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ActionIcon,
  Box,
  Group,
  Modal,
  NavLink,
  ScrollArea,
  Stack,
  Title,
  Tooltip,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';

import { useEscapeUnlessCovered } from '../hooks/useDialogAbove.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import {
  useShellSlots,
  type SettingsSection,
} from '../layouts/main-layout/ShellSlots.tsx';
import { settingsPartId, settingsSection } from './openSettings.ts';
import { leaveSettings } from './settings-leave.ts';
import { useSharedSettingsSections } from './settings-sections.tsx';
import classes from './SettingsDialog.module.css';

// Where the list and the open section take turns, as on a phone
const NARROW = '(max-width: 48em)';

// No sections of the edition's, for an edition that supplies none
const NO_SECTIONS: SettingsSection[] = [];

// A section with no status
const useNoStatus = () => undefined;

// One height for every section: 640 px, or the window's less the dialog's margins. A style, since
// Mantine's h would scale each length in it. It's the dialog's own, its border included, which the
// panes fill: the theme's border round every dialog then takes nothing from it, and a dialog as tall
// as the window allows doesn't scroll by the border's width
const HEIGHT = 'min(40rem, calc(100dvh - var(--modal-y-offset, 5dvh) * 2))';

// The dialog's height, and its body's, which the panes fill, on a screen wider than a phone's
const SIZED = { content: { height: HEIGHT }, body: { height: '100%' } };

// Over the page's dialogs. Its confirmations, such as Privacy's, open over it
const Z_INDEX = 202;

export default function SettingsDialog() {
  // ** global state ** //
  const { settingsSections = NO_SECTIONS } = useShellSlots();
  const sharedSections = useSharedSettingsSections();
  const activeOverlay = useOverlayStore((state) => state.activeOverlay);
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const narrow =
    useMediaQuery(NARROW, false, { getInitialValueInEffect: false }) ?? false;
  // ** local state ** //
  // Mounted closed, then open on the next render: Mantine records what to give the focus back to
  // as `opened` turns true, which a dialog mounted open, as the first Settings is, never sees
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // ** local vars ** //
  const sections = useMemo(
    () => [...settingsSections, ...sharedSections],
    [settingsSections, sharedSections]
  );
  const opened = mounted && activeOverlay?.type === 'settings';
  const asked = opened ? activeOverlay.section : undefined;
  const close = () => opened && leaveSettings(() => setActiveOverlay(null));
  // Escape is for a confirmation open over it, which closes alone
  useEscapeUnlessCovered(Z_INDEX, opened, close);

  return (
    <Modal
      opened={opened}
      onClose={close}
      withCloseButton={false}
      padding={0}
      size={880}
      fullScreen={narrow}
      styles={narrow ? undefined : SIZED}
      zIndex={Z_INDEX}
      closeOnEscape={false}
    >
      <SettingsPanes sections={sections} asked={asked} narrow={narrow} />
    </Modal>
  );
}

interface SettingsPanesProps {
  sections: SettingsSection[];
  /** The section an entry point asked for, while the dialog is open. */
  asked: string | undefined;
  narrow: boolean;
}

/** The list and the open section, which mount each time the dialog opens. */
function SettingsPanes({ sections, asked, narrow }: SettingsPanesProps) {
  // The sections' text follows a change of language at once, Settings → Language's included
  useLocaleChoice();

  // ** local state ** //
  const [chosen, setChosen] = useState(
    asked === undefined ? undefined : settingsSection(asked)
  );

  const listRef = useRef<HTMLDivElement>(null);

  // ** local vars ** //
  // The section asked for or chosen, by its id or one of its parts', else the first, but the list
  // on a narrow screen
  const open =
    sections.find(
      (section) =>
        section.id === chosen ||
        (chosen !== undefined && section.parts?.[chosen] !== undefined)
    ) ?? (narrow ? undefined : sections[0]);
  // The part asked for, which the open section names
  const part = chosen === undefined ? undefined : open?.parts?.[chosen];

  // ** effects ** //
  // Another entry point asks for a section while the dialog is open
  useEffect(() => {
    if (asked !== undefined) setChosen(settingsSection(asked));
  }, [asked]);

  // The part asked for, once its section shows
  useEffect(() => {
    if (part === undefined) return;
    document.getElementById(settingsPartId(part))?.scrollIntoView?.({
      block: 'start',
    });
  }, [part, open?.id]);

  // On a phone, shows the section, or the list on undefined, in place of the other, and focuses
  // its title, or the line of the section it leaves
  const show = (id: string | undefined) => {
    if (!narrow) {
      setChosen(id);
      return;
    }
    const left = open?.id;
    flushSync(() => setChosen(id));
    const to =
      id === undefined
        ? listRef.current?.querySelector<HTMLElement>(
            `[data-section="${left}"]`
          )
        : document.getElementById(`settings-${id}`);
    to?.focus({ preventScroll: true });
  };

  const list = (
    <Stack
      ref={listRef}
      component="nav"
      aria-label={t('Settings sections')}
      gap={2}
      w={narrow ? '100%' : 250}
      style={{ flexShrink: 0 }}
    >
      {sections.map((section) => (
        <SectionLink
          key={section.id}
          section={section}
          active={!narrow && section === open}
          narrow={narrow}
          onClick={() => leaveSettings(() => show(section.id))}
        />
      ))}
    </Stack>
  );

  // The dialog's close button, named for screen readers and in a tooltip
  const close = (
    <Tooltip label={t('Close')} withArrow>
      <Modal.CloseButton ml="auto" aria-label={t('Close')} />
    </Tooltip>
  );

  const heading = open && (
    <Group gap="xs" wrap="nowrap">
      {narrow && (
        <ActionIcon
          variant="subtle"
          aria-label={t('Back')}
          onClick={() => leaveSettings(() => show(undefined))}
        >
          <CustomIconWrapper icon="tabler:chevron-left" />
        </ActionIcon>
      )}
      <Title
        order={4}
        id={`settings-${open.id}`}
        fz="lg"
        fw={650}
        // Focused as the section opens on a phone
        tabIndex={narrow ? -1 : undefined}
      >
        {open.label}
      </Title>
      {!narrow && close}
    </Group>
  );

  // On a phone, the title and the close button head the list or the section, and stay as it scrolls
  if (narrow) {
    return (
      <Stack gap="md" px="md" pb="md" className={classes.phone}>
        <Group
          justify="space-between"
          wrap="nowrap"
          className={classes.phoneHeader}
        >
          <Modal.Title fz="lg" fw={700}>
            {t('Settings')}
          </Modal.Title>
          {close}
        </Group>
        {open ? (
          <Box
            component="section"
            aria-labelledby={`settings-${open.id}`}
            data-testid="settings-section"
          >
            <Box mb="md">{heading}</Box>
            <open.Component part={part} />
          </Box>
        ) : (
          list
        )}
      </Stack>
    );
  }

  // Elsewhere, the section's heading stays above its content, which scrolls
  return (
    <Group align="stretch" wrap="nowrap" gap={0} h="100%">
      <ScrollArea
        type="auto"
        className={classes.list}
        classNames={{ viewport: classes.listViewport }}
      >
        <Modal.Title fz={17} fw={700} mt={2} mb={12} ml={10}>
          {t('Settings')}
        </Modal.Title>
        {list}
      </ScrollArea>
      {open && (
        <Stack
          component="section"
          aria-labelledby={`settings-${open.id}`}
          data-testid="settings-section"
          gap={0}
          flex={1}
          miw={0}
        >
          <Box px={28} pt={18} pb="md">
            {heading}
          </Box>
          <ScrollArea type="auto" flex={1} mih={0} px={28} pb={22}>
            <open.Component part={part} />
          </ScrollArea>
        </Stack>
      )}
    </Group>
  );
}

interface SectionLinkProps {
  section: SettingsSection;
  active: boolean;
  /** Whether the section opens in place of the list. */
  narrow: boolean;
  onClick: () => void;
}

/** A section in the list: its icon, its label and its status. */
function SectionLink({ section, active, narrow, onClick }: SectionLinkProps) {
  const { useStatus = useNoStatus } = section;
  const status = useStatus();

  return (
    <NavLink
      component="button"
      data-section={section.id}
      label={section.label}
      description={status}
      leftSection={<CustomIconWrapper icon={section.icon} />}
      rightSection={
        narrow ? <CustomIconWrapper icon="tabler:chevron-right" /> : undefined
      }
      aria-current={active ? 'true' : undefined}
      onClick={onClick}
      className={classes.link}
    />
  );
}
