// A sample that didn't open: its bundle didn't download or import. Try again runs the
// route's loader again, and All samples loads the gallery, the site's page.
import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Center, Group, Stack, Text } from '@mantine/core';
import { rejectionMessage } from '@microquant/ui-core/core/backend/errors.ts';
import { usePageTitle } from '@microquant/ui-core/core/overlays/DocumentTitleSyncronizer.tsx';
import { Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { GALLERY } from './site-pages.ts';

// Try again was pressed, and the sample hasn't opened since. While the loader runs again, the route
// shows its loading page in place of this one, which takes the focus with it, and a failure
// mounts this page anew: its Try again then takes the focus back, so Enter tries once more
let retrying = false;

export function SampleError({ error }: ErrorComponentProps) {
  const router = useRouter();
  const [message, setMessage] = useState<string>();
  const tryAgain = useRef<HTMLButtonElement>(null);
  // The tab says it too, as every page's does
  usePageTitle(t("This sample didn't open"));
  useEffect(() => {
    let current = true;
    void rejectionMessage(error).then((text) => current && setMessage(text));
    return () => {
      current = false;
    };
  }, [error]);
  // Only after a press: on arrival the focus stays where it is, as on every page
  useEffect(() => {
    if (!retrying) return;
    retrying = false;
    const active = document.activeElement;
    if (active === null || active === document.body) {
      tryAgain.current?.focus();
    }
  }, []);

  const retry = () => {
    retrying = true;
    // A sample that opens goes to its dagboard, and no page of this one is left to take the focus
    const stop = router.subscribe('onResolved', ({ pathChanged }) => {
      if (pathChanged) {
        retrying = false;
        stop();
      }
    });
    void router.invalidate();
  };

  return (
    <Center mih="100%" p="xl">
      <Alert color="red" title={t("This sample didn't open")} maw={560} w="100%">
        <Stack gap="sm">
          <Text size="sm">{message}</Text>
          <Group gap="xs">
            <Button ref={tryAgain} size="xs" onClick={retry}>
              {t('Try again')}
            </Button>
            <Button size="xs" variant="default" component={Link} {...GALLERY}>
              {t('All samples')}
            </Button>
          </Group>
        </Stack>
      </Alert>
    </Center>
  );
}
