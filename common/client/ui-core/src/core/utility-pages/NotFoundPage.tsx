import { t } from '@microquant/model/core/i18n/locale';
import { Center, Container, Group, Stack, Text, Title } from '@mantine/core';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import useAppRouter from '../hooks/useAppRouter.tsx';
import { usePageTitle } from '../overlays/DocumentTitleSyncronizer.tsx';
import { useScope } from '../tenant/TenantProvider.tsx';

export default function NotFoundPage() {
  const { push } = useAppRouter();
  const scope = useScope();
  // The tab says it too, as every page's does
  usePageTitle(t('Page not found'));
  return (
    <Container
      h="100vh"
      style={{ display: 'flex', justifyContent: 'center', paddingTop: '10%' }}
    >
      <Stack>
        <Group justify="center">
          <Center>
            <CustomIcon
              icon="tabler:error-404"
              style={{ fontSize: '6.4rem' }}
            />
          </Center>
        </Group>
        <Group justify="center">
          <Title>{t('Page not found')}</Title>
        </Group>
        <Group justify="center">
          <Text c="dimmed" size="lg" ta="center">
            {t('Check the address, or go home.')}
          </Text>
        </Group>
        <Group justify="center">
          <CustomButton onClick={() => push(scope.links.home(scope.rootOrg))}>
            {t('Go home')}
          </CustomButton>
        </Group>
      </Stack>
    </Container>
  );
}
