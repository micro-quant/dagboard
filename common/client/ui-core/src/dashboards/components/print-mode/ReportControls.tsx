import {
  Box,
  Button,
  Card,
  CloseButton,
  Group,
  Menu,
  Modal,
  Transition,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useState } from 'react';
import { t } from '@microquant/model/core/i18n/locale';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useSearch } from '@tanstack/react-router';

import { UncontrolledCommonForm } from '../../../core/common/CommonForm/UncontrolledCommonForm.tsx';
import useLayoutStore from '../../../core/hooks/useLayoutStore.ts';
import type { Size } from '../../gridstack/gridsize-util.ts';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { useImagePdf } from './hooks/useImagePdf.ts';
import useReportModeControls from './hooks/useReportModeControls.ts';
import { requestReportPrint } from './hooks/useReportPrint.ts';
import {
  pageSetupFields,
  pageSetupValues,
  reportFromPageSetup,
} from './utils/page-setup-form.ts';
import {
  keepFocusOnToolbar,
  keepFocusOnPdfOptions,
  useFocusChecks,
} from './utils/report-focus.ts';

type FocusChecks = ReturnType<typeof useFocusChecks>;

/** The bar's height, which the report keeps free above the dagboard */
const BAR_HEIGHT = '66.8px';

/**
 * The bar above a report: while it's viewed, ways to save it as a PDF, and while it's edited, its
 * Page Setup. Its close button leaves the report.
 */
export const ReportControls = () => {
  const { layout } = useSearch({
    strict: false,
  }) as { layout: Size | undefined };
  const isPreviewOrViewMode = useLayoutStore(
    (state) => state.dashboardEditMode === undefined
  );
  const imagePdf = useImagePdf();
  const [pageSetupOpened, pageSetup] = useDisclosure(false);
  // The bar stays as the report closes, unlike its buttons, so it owns their focus checks
  const keepFocus = useFocusChecks();

  return (
    <Transition
      mounted={layout === 'report'}
      transition="slide-down"
      duration={400}
      timingFunction="ease"
    >
      {(styles) => (
        <Box
          className="display-none-during-browser-print"
          data-html2canvas-ignore
        >
          <Box h={BAR_HEIGHT} />
          {/* position the controls fixed to view
            while still consuming the vertical space, between the shell's drawers where
            they're docked, and under a phone's sheet and its scrim */}
          <Group
            pos="fixed"
            style={{
              top: 'var(--app-shell-header-offset, 0rem)',
              left: 'var(--app-shell-navbar-offset, 0rem)',
              right: 'var(--app-shell-aside-offset, 0rem)',
              zIndex: 200,
            }}
          >
            <Card
              withBorder
              style={styles}
              w="100%"
              mih={BAR_HEIGHT}
              p={0}
              px="md"
              pb={4}
            >
              <Group justify="space-between" h="100%" my="auto">
                {isPreviewOrViewMode ? (
                  <SavePdfButtons {...imagePdf} keepFocus={keepFocus} />
                ) : (
                  <CustomButton
                    onClick={pageSetup.open}
                    leftSection={<CustomIconWrapper icon="tabler:file-pencil" />}
                    data-tour="report-page-setup"
                  >
                    {t('Page Setup')}
                  </CustomButton>
                )}

                <Group>
                  <ExitReportButton keepFocus={keepFocus} />
                </Group>
              </Group>
            </Card>
            <PageSetupModal opened={pageSetupOpened} onClose={pageSetup.close} />
          </Group>
        </Box>
      )}
    </Transition>
  );
};

/** Save as PDF, through the browser's print, with a menu of the fallback: the page as images. */
function SavePdfButtons({
  isGenerating,
  generate,
  keepFocus,
}: ReturnType<typeof useImagePdf> & { keepFocus: FocusChecks }) {
  return (
    <Button.Group>
      <CustomButton
        data-tour="report-generate-pdf"
        onClick={requestReportPrint}
        leftSection={<CustomIconWrapper icon="tabler:file-type-pdf" />}
        loading={isGenerating}
      >
        {t('Save as PDF')}
      </CustomButton>
      <Menu position="bottom-end">
        <Menu.Target>
          <CustomButton
            px={8}
            aria-label={t('More ways to save a PDF')}
            data-tour="report-pdf-options"
            disabled={isGenerating}
          >
            <CustomIconWrapper icon="tabler:chevron-down" />
          </CustomButton>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            leftSection={<CustomIconWrapper icon="tabler:photo" />}
            // The menu gives the focus back to its button, which is disabled until the PDF is made
            onClick={() =>
              void generate().then(() => keepFocus(keepFocusOnPdfOptions))
            }
          >
            {t('Download PDF (image)')}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Button.Group>
  );
}

/** Leaves the report, and its editing with it, with the focus on the toolbar's Share. */
function ExitReportButton({ keepFocus }: { keepFocus: FocusChecks }) {
  const { exitReportMode } = useReportModeControls();
  const setDashboardEditMode = useLayoutStore(
    (state) => state.setDashboardEditMode
  );
  return (
    <CloseButton
      // The theme's own "Close" wouldn't say what it closes: the bar isn't a dialog
      aria-label={t('Close the report')}
      data-tour="report-close"
      onClick={() => {
        exitReportMode();
        setDashboardEditMode(undefined);
        // The bar goes with the report
        keepFocus(keepFocusOnToolbar);
      }}
    />
  );
}

/** The report's Page Setup, which saves its paper, margins, header and footer to the dagboard. */
function PageSetupModal({
  opened,
  onClose,
}: {
  opened: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      withinPortal={false}
      opened={opened}
      onClose={onClose}
      title={t('Page Setup')}
    >
      <PageSetupForm onClose={onClose} />
    </Modal>
  );
}

/**
 * The Page Setup's form, which starts from the report's settings as the dialog opens and keeps
 * those values until it closes. Apply's new settings would otherwise reset the form as the dialog
 * closes, and its first field would take the focus, which the dialog then wouldn't give back to
 * the Page Setup button.
 */
function PageSetupForm({ onClose }: { onClose: () => void }) {
  const settings = useDagboardContext((state) => state.dashboard.settings);
  const updateDagboardSettings = useDagboardContext(
    (s) => s.updateDagboardSettings
  );
  const [initialValues] = useState(() => pageSetupValues(settings.report));

  return (
    <UncontrolledCommonForm
      initialValues={initialValues}
      sectionsDefaultClosed
      fields={pageSetupFields()}
      onSubmit={(values) => {
        updateDagboardSettings({
          ...settings,
          report: reportFromPageSetup(values),
        });
        onClose();
      }}
      submitButtonOptions={{
        label: t('Apply'),
      }}
    />
  );
}
