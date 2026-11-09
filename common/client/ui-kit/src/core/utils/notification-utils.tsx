import type { ReactNode } from 'react';
import type { MantineColor } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { t } from '@microquant/model/core/i18n/locale';

import CustomIcon from '../custom/CustomIcon.tsx';
import { INFO_ICON } from './constants.ts';

/**
What a notification may set beyond its kind's: an id, which shows it once at a time and lets
`notifications.hide` close it, and how long it stays, or `false` until it's closed.
*/
interface NotifyOptions {
  id?: string;
  autoClose?: number | false;
}

/**
This is a helper method to ensure ALL notification export methods share a common pattern
*/
function notify(
  title: string,
  autoClose: number | boolean,
  icon: React.ReactNode,
  color: MantineColor,
  message?: ReactNode,
  options?: NotifyOptions
) {
  notifications.show({ title, message, autoClose, icon, color, ...options });
}

/**
An error stays until it's closed: often it's the only place that says what went wrong, and a timer
would take it away while it's being read, or while the keyboard focus is on it.
*/
export function notifyError(title: string, message?: ReactNode) {
  notify(
    t('Error: {title}', { title }),
    false,
    <CustomIcon icon="tabler:x" />,
    'red',
    message
  );
}

export function notifyWarning(
  title: string,
  message?: ReactNode,
  options?: NotifyOptions
) {
  notify(
    t('Warning: {title}', { title }),
    3000,
    <CustomIcon icon="tabler:exclamation-mark" />,
    'yellow',
    message,
    options
  );
}

export function notifySuccess(title: string, message?: ReactNode) {
  notify(
    t('Success: {title}', { title }),
    3000,
    <CustomIcon icon="tabler:check" />,
    'green',
    message
  );
}

export function notifyInfo(title: string, message?: ReactNode) {
  notify(
    t('Info: {title}', { title }),
    3000,
    <CustomIcon icon={INFO_ICON} />,
    'blue',
    message
  );
}
