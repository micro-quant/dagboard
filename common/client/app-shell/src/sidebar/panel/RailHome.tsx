// The rail's link to the home, where the sidebar has the logo.
import { Tooltip, UnstyledButton } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { Link } from '@tanstack/react-router';
import { icon } from './icons.tsx';
import { HOME_ACTIVE } from './open-page.ts';
import type { Classes } from './styles.ts';

/**
 * The rail's first: the edition's symbol, from its loader's mark, a link to the home, as the sidebar
 * starts with the wordmark, or the home's icon for an edition with no symbol. Both say the
 * home is the page open, and the rail's shows it selected.
 */
export function RailHome({ classes }: { classes: Classes }) {
  const scope = useScope();
  const { loaderMark: mark } = useShellSlots();
  const symbol = mark?.symbol;
  return (
    <Tooltip label={t('Home')} position="right">
      <UnstyledButton component={Link} to={scope.links.home(scope.rootOrg)} aria-label={t('Home')} activeOptions={HOME_ACTIVE} className={classes.railHome}>
        {mark === undefined || symbol === undefined ? (
          icon('tabler:home', 'md')
        ) : (
          <svg
            viewBox={`0 0 ${symbol.width} ${symbol.height}`}
            width={28}
            height={28}
            fill="none"
            strokeWidth={mark.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            {symbol.paths.map(({ d, accent }) => (
              <path key={d} d={d} stroke={accent ? 'var(--brand-accent)' : 'var(--brand-ink)'} />
            ))}
          </svg>
        )}
      </UnstyledButton>
    </Tooltip>
  );
}
