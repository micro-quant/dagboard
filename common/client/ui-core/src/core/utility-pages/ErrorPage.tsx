import { t } from '@microquant/model/core/i18n/locale';
import { Center, Container, Group, Stack, Text, Title } from '@mantine/core';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { useEffect, useId, useRef } from 'react';

import useAppRouter from '../hooks/useAppRouter.tsx';
import { usePageTitle } from '../overlays/DocumentTitleSyncronizer.tsx';
import { useScope } from '../tenant/TenantProvider.tsx';
import { isPageError } from '../types/PageError.ts';

/**
 * A route's page in place of one that failed, as it loaded or while it was open. It can show on the
 * same path, as when a page throws as it draws, where no navigation says the new page and the
 * control that had the focus has gone with the page: so the focus moves to Try again, whose
 * description says what failed. Try again loads the route again, its data and its component, which
 * clears a passing failure, such as a lost connection; Go home leaves it.
 */
export default function ErrorPage({ error }: Partial<ErrorComponentProps>) {
  // global state
  const { push } = useAppRouter();
  const router = useRouter();
  const scope = useScope();
  // local state
  const tryAgain = useRef<HTMLButtonElement>(null);
  const messageId = useId();
  // The tab says it too, as every page's does
  usePageTitle(t('Something went wrong'));

  // local vars
  const errorMsg = isPageError(error)
    ? error.message
    : t('Something went wrong. Reload the page, or contact support if it continues.');

  // effects
  useEffect(() => {
    tryAgain.current?.focus();
  }, []);

  return (
    <Container
      h="100vh"
      style={{ display: 'flex', justifyContent: 'center', paddingTop: '10%' }}
    >
      <Stack>
        <Group justify="center">
          <Center>
            <CustomIcon
              icon="tabler:alert-circle"
              style={{ fontSize: '6.4rem' }}
            />
          </Center>
        </Group>
        <Group justify="center">
          <Title>{t('Something went wrong')}</Title>
        </Group>
        <Group justify="center">
          <Text id={messageId} c="dimmed" size="lg" ta="center">
            {errorMsg}
          </Text>
        </Group>
        <Group justify="center">
          <CustomButton
            ref={tryAgain}
            aria-describedby={messageId}
            onClick={() => void router.invalidate()}
          >
            {t('Try again')}
          </CustomButton>
          <CustomButton
            variant="default"
            onClick={() => push(scope.links.home(scope.rootOrg))}
          >
            {t('Go home')}
          </CustomButton>
        </Group>
      </Stack>
    </Container>
  );
}
