// A part of the app in a chunk of its own, such as a dialog, a drawer or a panel, that doesn't take
// the page down when its code doesn't download, as when the connection drops. React.lazy keeps a
// rejected load for the page's life, and so do browsers that keep a failed import() for the page,
// as Chromium does, so a part whose load failed can't load again until the page reloads: it says
// so where it would have shown, and offers the reload, or, for a part the user didn't open, shows
// nothing. The rest of the page goes on working, and keeps what the user hasn't saved.
import { t } from '@microquant/model/core/i18n/locale';
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { Alert, Button, Modal, Stack, Text } from '@mantine/core';

/**
 * What a part whose code didn't download shows: `notice` says so in its place, `none` shows
 * nothing, for a part that's always mounted, such as an overlay that waits to be opened, and a
 * dialog says so in a dialog of its own, for a part that is a dialog: open while `useOpened` says
 * the part is, and `close` closing it, as the part's own would.
 */
type PartFallback = 'notice' | 'none' | { dialog: { useOpened: () => boolean; close: () => void } };

/** What a part that didn't load says, and its Reload button. */
function PartLoadFailed({ reload = () => location.reload() }: { reload?: () => void }) {
  return (
    <Alert color="red" title={t("This part of the app didn't load")} m="md">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{t("Its code didn't download, as when the connection drops. Reload the page to try again.")}</Text>
        <Button size="xs" variant="default" onClick={reload}>
          {t('Reload')}
        </Button>
      </Stack>
    </Alert>
  );
}

// A dialog's place, open while the dialog is
function DialogLoadFailed({ useOpened, close }: { useOpened: () => boolean; close: () => void }) {
  return (
    <Modal opened={useOpened()} onClose={close} title={t("This part of the app didn't load")}>
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{t("Its code didn't download, as when the connection drops. Reload the page to try again.")}</Text>
        <Button size="xs" variant="default" onClick={() => location.reload()}>
          {t('Reload')}
        </Button>
      </Stack>
    </Modal>
  );
}

const Notice = () => <PartLoadFailed />;
const Nothing = () => null;

function fallbackOf(fallback: PartFallback): ComponentType {
  if (fallback === 'notice') return Notice;
  if (fallback === 'none') return Nothing;
  const { useOpened, close } = fallback.dialog;
  return () => <DialogLoadFailed useOpened={useOpened} close={close} />;
}

/**
 * React.lazy's component of the part that `load` imports, which shows `fallback` rather than
 * throwing to the page's error boundary when the import fails. The console says why.
 */
// The components React.lazy takes, whatever their props
type LazyComponent = Parameters<typeof lazy>[0] extends () => Promise<{ default: infer C }> ? C : never;

export function lazyPart<T extends LazyComponent>(
  load: () => Promise<{ default: T }>,
  { fallback = 'notice' }: { fallback?: PartFallback } = {},
): LazyExoticComponent<T> {
  return lazy(() =>
    load().catch((error: unknown) => {
      console.error("A part of the app didn't load:", error);
      return { default: fallbackOf(fallback) as unknown as T };
    }),
  );
}
