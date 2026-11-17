// The dagboard's Share dialog, in two tabs, after the edition's own tab where it has one, such as
// studio's People, which says who can open the dagboard where it's kept: Link, then PDF,
// PdfDialog's, which prints the dagboard as the screen shows it, lays it out as its report, or
// opens the report's layout to edit, the one way to the report. Link, LinkTab's, shows only where
// the backend's storage can say where the dagboard lives, as the single-user edition's can, so
// elsewhere the dialog has PDF alone. It opens on the tab it's opened on, as the right-click menu's
// Share… opens it on PDF, else on the tab opened last in the browser tab's session, else on Link
// where there is one.
// It looks as Make's dialog does: its title beside its icon, the ways to make it shareable as
// cards, the chosen one's details under them, and where the dagboard is kept as a row, with the
// app's own icons.
import { Modal, Tabs } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../core/backend/BackendProvider.tsx';
import { ShareTitle } from '../../core/bundles/ShareParts.tsx';
import { useShellSlotsIfAny } from '../../core/layouts/main-layout/ShellSlots.tsx';
import type { ScreenPrintRequest } from '../components/print-mode/hooks/useScreenPrint.ts';
import { LinkTab } from './link-tab/LinkTab.tsx';
import { PdfDialog } from './PdfDialog.tsx';
import type { ShareTab } from './share-dialog.ts';
import { openingTab, shareTabs, storeTab } from './share-tabs.ts';

export { SHARE_TAB_KEY } from './share-tabs.ts';

/**
 * The dialog, for the dagboard titled `dagboard`, which has changes not saved yet when `unsaved`,
 * kept in the org and bucket `place` names, opened on `tab` when given, else the tab opened last,
 * else the first. The edition's tab, such as studio's People, needs `place`. PDF's Save as PDF
 * closes it and asks `onSave` for the PDF, its Lay out as a report closes it and asks `onReport`
 * for the report, and its Edit report layout closes it and asks `onEditReport` for the report's
 * layout.
 */
export function ShareDialog({
  dagboard,
  unsaved,
  place,
  functions,
  opened,
  tab,
  onClose,
  onSave,
  onReport,
  onEditReport,
}: {
  dagboard: string;
  unsaved: boolean;
  place?: { org: string; bucket: string };
  /** The dagboard's bricks, by their function ids, for the edition's tab */
  functions?: string[];
  opened: boolean;
  tab?: ShareTab;
  onClose: () => void;
  onSave: (request: ScreenPrintRequest) => void;
  onReport: () => void;
  /** Where edit mode can be turned on, so not on a phone */
  onEditReport?: () => void;
}) {
  // ** global state ** //
  const { storage } = useBackend();
  const { shareTab, track } = useShellSlotsIfAny();

  // ** local vars ** //
  const linked = storage?.share !== undefined;
  const edition = shareTab !== undefined && place !== undefined;
  const first = openingTab(shareTabs(edition, linked), tab);
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <ShareTitle
          icon="tabler:share"
          title={t('Share {name}', { name: dagboard })}
        />
      }
      size="lg"
      radius="lg"
      padding={24}
    >
      {/* Opens on the tab asked for, else the tab opened last, and Link checks again each time it
          shows */}
      {opened && (
        <Tabs
          defaultValue={first}
          onChange={storeTab}
          keepMounted={false}
        >
          {/* The dialog's first focus is on the tab it opens on, not its close button */}
          <Tabs.List mb="md">
            {edition && (
              <Tabs.Tab
                value="edition"
                data-tour="share-dialog-edition"
                data-autofocus={first === 'edition' || undefined}
              >
                {shareTab.label}
              </Tabs.Tab>
            )}
            {linked && (
              <Tabs.Tab
                value="link"
                data-tour="share-dialog-link"
                data-autofocus={first === 'link' || undefined}
              >
                {t('Link')}
              </Tabs.Tab>
            )}
            <Tabs.Tab
              value="pdf"
              data-tour="share-dialog-pdf"
              data-autofocus={first === 'pdf' || undefined}
            >
              {t('PDF')}
            </Tabs.Tab>
          </Tabs.List>
          {edition && (
            <Tabs.Panel value="edition">
              <shareTab.Panel
                {...place}
                item={{ kind: 'dagboard', title: dagboard, functions }}
              />
            </Tabs.Panel>
          )}
          {linked && (
            <Tabs.Panel value="link">
              <LinkTab
                dagboard={dagboard}
                bucket={place?.bucket}
                unsaved={unsaved}
                onClose={onClose}
              />
            </Tabs.Panel>
          )}
          <Tabs.Panel value="pdf">
            <PdfDialog
              onSave={(request) => {
                onClose();
                onSave(request);
                track?.('Dagboard shared', { method: 'pdf' });
              }}
              onReport={() => {
                onClose();
                onReport();
              }}
              onEditReport={
                onEditReport &&
                (() => {
                  onClose();
                  onEditReport();
                })
              }
            />
          </Tabs.Panel>
        </Tabs>
      )}
    </Modal>
  );
}
