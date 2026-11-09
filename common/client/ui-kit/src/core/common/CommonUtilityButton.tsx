import { t } from '@microquant/model/core/i18n/locale';
import { forwardRef, type ReactNode } from 'react';
import { openContextModal } from '@mantine/modals';

import CustomIcon from '../custom/CustomIcon.tsx';
import CustomButton, { type CustomButtonProps } from '../custom/CustomButton.tsx';
import {
  ADD_ICON,
  ALERT_ICON,
  CANCEL_ICON,
  cv,
  DELETE_ICON,
  RESET_ICON,
} from '../utils/constants.ts';
import { openConfirmModal } from './modals/useConfirmModal.tsx';

type CommonUtilityButtonProps = Omit<CustomButtonProps, 'onClick'> & {
  children?: ReactNode;
  onlyIconWhenExtraSmall?: boolean;
} & UtilityAction;

type UtilityAction = DeleteProps | AddProps | ResetProps | CancelProps | SaveProps;
type UtilityType = UtilityAction['type'];
type HandlerProps<T extends UtilityType> = Extract<
  UtilityAction,
  { type: T }
>['handlerProps'];

interface DeleteProps {
  type: 'delete';
  handlerProps: {
    itemLabel?: string;
    itemType?: string;
    withConfirmation?: boolean;
    onDelete: () => void;
  };
}

interface SaveProps {
  type: 'save';
  handlerProps: {
    onSave: () => void;
  };
}

interface CancelProps {
  type: 'cancel';
  handlerProps: {
    onCancel: () => void;
  };
}

interface AddProps {
  type: 'add';
  handlerProps: {
    onAdd: () => void;
  };
}
interface ResetProps {
  type: 'reset';
  handlerProps: {
    itemLabel?: string;
    withConfirmation?: boolean;
    onReset: () => void;
  };
}

interface UtilityButtonType<T extends UtilityType> {
  handler: (props: HandlerProps<T>) => void;
  icon: string;
  label: string;
  color: string;
}

// A mapped type, so that typeMap[type].handler takes that type's handlerProps
const typeMap: { [T in UtilityType]: UtilityButtonType<T> } = {
  save: {
    icon: 'tabler:device-floppy',
    get label() {
      return t('Save');
    },
    color: cv.primary,
    handler: ({ onSave }: SaveProps['handlerProps']) => onSave(),
  },
  delete: {
    icon: DELETE_ICON,
    get label() {
      return t('Delete');
    },
    color: 'red',
    handler: ({
      itemLabel,
      itemType,
      withConfirmation = true,
      onDelete,
    }: DeleteProps['handlerProps']) =>
      withConfirmation
        ? openContextModal({
            modal: 'DeletionModal',
            title: t('Delete {name}', { name: itemLabel ?? '' }),
            withCloseButton: false,
            innerProps: {
              message: t(
                '{type, select, function {This will delete the function "{name}".} other {This will delete "{name}".}}',
                { type: itemType ?? '', name: itemLabel ?? '' }
              ),
              subtitle: t("This can't be undone"),
              confirmButtonText: t('Delete'),
              onDelete,
            },
          })
        : onDelete(),
  },
  cancel: {
    icon: CANCEL_ICON,
    get label() {
      return t('Cancel');
    },
    color: 'gray',
    handler: ({ onCancel }: CancelProps['handlerProps']) => onCancel(),
  },
  add: {
    icon: ADD_ICON,
    get label() {
      return t('Add');
    },
    color: cv.primary,
    handler: ({ onAdd }: AddProps['handlerProps']) => onAdd(),
  },
  reset: {
    icon: RESET_ICON,
    get label() {
      return t('Reset');
    },
    color: 'orange',
    handler: ({
      onReset,
      itemLabel,
      withConfirmation = true,
    }: ResetProps['handlerProps']) => {
      withConfirmation
        ? openConfirmModal({
            title: t('Reset {name}', { name: itemLabel ?? '' }),
            onConfirm: onReset,
            alert: {
              title: t("This can't be undone."),
              text: t('This will reset {name} to its last saved state.', {
                name: itemLabel ?? '',
              }),
              color: 'orange',
              icon: ALERT_ICON,
            },
            confirmBtn: {
              label: t('Reset'),
              color: 'orange',
              icon: RESET_ICON,
            },
          })
        : onReset();
    },
  },
};

function runHandler<T extends UtilityType>({
  type,
  handlerProps,
}: {
  type: T;
  handlerProps: HandlerProps<T>;
}) {
  typeMap[type].handler(handlerProps);
}

export const CommonUtilityButton = forwardRef<
  HTMLButtonElement,
  CommonUtilityButtonProps
>(
  (props: CommonUtilityButtonProps, ref) => {
    const {
      children,
      type,
      // Left out of the button's props: runHandler reads it from props
      handlerProps,
      onlyIconWhenExtraSmall = true,
      ...buttonProps
    } = props;
    const { icon, label, color } = typeMap[type];

    return (
      <CustomButton
        {...buttonProps}
        ref={ref}
        onClick={() => runHandler(props)}
        leftIcon={<CustomIcon icon={icon} />}
        color={color}
        onlyIconWhenExtraSmall={onlyIconWhenExtraSmall}
      >
        {children || label}
      </CustomButton>
    );
  }
);
CommonUtilityButton.displayName = 'CommonUtilityButton';
