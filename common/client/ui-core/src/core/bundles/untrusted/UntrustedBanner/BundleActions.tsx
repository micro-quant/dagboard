import { Button, Group, Select } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import useAppRouter from '../../../hooks/useAppRouter.tsx';
import { useScope } from '../../../tenant/TenantProvider.tsx';
import type { OutsideBundle } from '../untrusted-store.ts';
import { useUntrustedStore } from '../untrusted-store.ts';

// The preview's actions: another of the bundle's dagboards, the trust dialog, under `primary`, and
// with View code too, and Discard, which forgets the bundle and leads home
export function BundleActions({
  bundle,
  dashboardId,
  primary,
  viewCode = false,
}: {
  bundle: OutsideBundle;
  dashboardId: string;
  primary: string;
  viewCode?: boolean;
}) {
  const scope = useScope();
  const { push } = useAppRouter();
  const ids = bundle.untrusted.dagboards.map(({ id }) => id);
  const review = () => useUntrustedStore.getState().openReview(dashboardId);

  const discard = () => {
    useUntrustedStore.getState().discard();
    push(scope.links.home(scope.rootOrg));
  };

  return (
    <Group gap="sm">
      {ids.length > 1 && scope.links.untrustedPreview && (
        <Select
          aria-label={t('Dagboard')}
          size="xs"
          data={ids}
          value={dashboardId}
          allowDeselect={false}
          onChange={(id) => id && push(scope.links.untrustedPreview!(id))}
        />
      )}
      {viewCode && (
        <Button size="xs" variant="default" onClick={review}>
          {t('View code')}
        </Button>
      )}
      <Button size="xs" color="orange" onClick={review}>
        {primary}
      </Button>
      <Button size="xs" variant="default" onClick={discard}>
        {t('Discard')}
      </Button>
    </Group>
  );
}
