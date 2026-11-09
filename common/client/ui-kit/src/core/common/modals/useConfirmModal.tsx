import { t } from '@microquant/model/core/i18n/locale';
import { Alert, type ButtonProps } from '@mantine/core';
import {
  openConfirmModal as mantineOpenConfirmModal,
  modals,
} from '@mantine/modals';

import CustomIcon from '../../custom/CustomIcon.tsx';
import { CANCEL_ICON } from '../../utils/constants.ts';

interface OpenModalProps {
  title?: string;
  /** The modal's id, its title by default */
  modalId?: string;
  onConfirm: () => void;
  onCancel?: () => void;
  /** When it closes, however it does: confirmed, cancelled, dismissed or closed by another. */
  onClose?: () => void;
  alert?: {
    title?: string;
    color?: string;
    text?: string;
    icon?: string;
  };
  confirmBtn?: {
    label?: string;
    color?: string;
    icon?: string;
    variant?: ButtonProps['variant'];
  };
  cancelBtn?: {
    label?: string;
    color?: string;
    icon?: string;
    variant?: ButtonProps['variant'];
  };
  /** Above another dialog it opens over, such as Settings */
  zIndex?: number;
}

export function openConfirmModal({
  title = t('Are you sure?'),
  modalId = title,
  onConfirm,
  onCancel,
  onClose,
  alert,
  confirmBtn,
  cancelBtn,
  zIndex,
}: OpenModalProps) {
  const {
    title: alertTitle = t("This can't be undone."),
    color: alertColor = 'orange',
    text: alertText = undefined,
    icon: alertIcon = 'tabler:exclamation-circle',
  } = alert || {};

  const {
    label: confirmLabel = t('Confirm'),
    color: confirmColor = 'orange',
    icon: confirmIcon = 'tabler:check',
    variant: confirmVariant = 'filled',
  } = confirmBtn || {};

  const {
    label: cancelLabel = t('Cancel'),
    color: cancelColor = 'gray',
    icon: cancelIcon = CANCEL_ICON,
    variant: cancelVariant = 'outline',
  } = cancelBtn || {};

  // What has the focus as it opens, which gets it back once it has closed
  const opener =
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null;
  // The dialog, found from its content
  let dialog: Element | null = null;

  mantineOpenConfirmModal({
    title,
    modalId,
    onConfirm: () => {
      onConfirm();
      modals.close(modalId);
    },
    onCancel,
    onClose,
    // Mantine gives the focus back as it starts to close, unless the focus has moved by then. An
    // Escape pressed as the dialog appears, before its focus trap's timer has moved the focus in,
    // closes it with the focus still on the opener: the trap then moves the focus into the closing
    // dialog, Mantine leaves it there, and it drops to the page as the dialog goes. Once it has
    // gone, a focus still in it, or on the page, goes back to the opener.
    onExitTransitionEnd: () => {
      const focused = document.activeElement;
      const lost =
        focused === null ||
        focused === document.body ||
        (dialog?.contains(focused) ?? false);
      if (lost && opener?.isConnected) opener.focus({ preventScroll: true });
    },
    closeOnConfirm: false,
    ...(zIndex !== undefined && { zIndex }),
    children: (
      <Alert
        ref={(alertNode) => {
          if (alertNode) dialog = alertNode.closest('[role="dialog"]');
        }}
        title={alertTitle}
        color={alertColor}
        icon={<CustomIcon icon={alertIcon} />}
        mx="-md"
        radius="0"
      >
        {alertText}
      </Alert>
    ),
    labels: { confirm: confirmLabel, cancel: cancelLabel },
    confirmProps: {
      color: confirmColor,
      leftSection: <CustomIcon icon={confirmIcon} />,
      variant: confirmVariant,
    },
    cancelProps: {
      color: cancelColor,
      variant: cancelVariant,
      leftSection: <CustomIcon icon={cancelIcon} />,
    },
  });
}
