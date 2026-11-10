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

/** How long a toast that closes by itself stays, in ms, however short or long its text. */
const SHORTEST = 3000;
const LONGEST = 10_000;

/**
How long a toast that closes by itself stays, in ms: a second to notice it, then time to read its
title and its message, at about 170 words a minute, so that a long one isn't gone before it's read.
A message that isn't plain text counts for nothing.
*/
function readingTime(title: string, message?: ReactNode): number {
  const text =
    typeof message === 'string' || typeof message === 'number'
      ? `${title} ${message}`
      : title;
  return Math.min(LONGEST, Math.max(SHORTEST, 1000 + text.length * 60));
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
  options?: NotifyOptions & { onClose?: () => void }
) {
  notifications.show({ title, message, autoClose, icon, color, ...options });
}

/** The id of each error toast shown or waiting to show, by its title and message. */
const errorToasts = new Map<string, string>();
let errorCount = 0;

/**
An error stays until it's closed: often it's the only place that says what went wrong, and a timer
would take it away while it's being read, or while the keyboard focus is on it.

An error the same as one already shown, or waiting, takes its place rather than adding a copy: the
app shows only a few toasts at a time and keeps the rest waiting until one closes, so copies of an
error that stays would hide every toast after them. It shows as a new toast, so a screen reader
says it again, as it would for a new failure.
*/
export function notifyError(title: string, message?: ReactNode) {
  const heading = t('Error: {title}', { title });
  // only a message in plain text can be compared
  const text =
    message === undefined ||
    message === null ||
    typeof message === 'string' ||
    typeof message === 'number'
      ? `${heading}\n${message ?? ''}`
      : undefined;
  const id = `error-${(errorCount += 1)}`;
  if (text !== undefined) {
    const shown = errorToasts.get(text);
    if (shown) notifications.hide(shown);
    errorToasts.set(text, id);
  }
  notify(heading, false, <CustomIcon icon="tabler:x" />, 'red', message, {
    id,
    onClose: () => {
      if (text !== undefined && errorToasts.get(text) === id) {
        errorToasts.delete(text);
      }
    },
  });
}

export function notifyWarning(
  title: string,
  message?: ReactNode,
  options?: NotifyOptions
) {
  const heading = t('Warning: {title}', { title });
  notify(
    heading,
    readingTime(heading, message),
    <CustomIcon icon="tabler:exclamation-mark" />,
    'yellow',
    message,
    options
  );
}

export function notifySuccess(title: string, message?: ReactNode) {
  const heading = t('Success: {title}', { title });
  notify(
    heading,
    readingTime(heading, message),
    <CustomIcon icon="tabler:check" />,
    'green',
    message
  );
}

export function notifyInfo(title: string, message?: ReactNode) {
  const heading = t('Info: {title}', { title });
  notify(
    heading,
    readingTime(heading, message),
    <CustomIcon icon={INFO_ICON} />,
    'blue',
    message
  );
}
