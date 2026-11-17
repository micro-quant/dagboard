// What to expect, under the welcome's chips: it runs in the browser, needs no sign-up, uses the
// visitor's own AI key, and is open source, which links the public repo, with its star count once
// GitHub has given it (github-stars.ts). Without the repo's URL in the config, it doesn't say open
// source. Under it, Safari's and Firefox's visitors get the browser note (browser-note.tsx).
import { Anchor, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { numberFormat, t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import type { ReactNode } from 'react';
import { APP_CONFIG, type AppConfig } from '../config.ts';
import { BrowserNote } from './browser-note.tsx';
import { useGitHubStars } from './github-stars.ts';

/** The repo's link, "Open source", with its star count once there is one. */
function OpenSource({ href, asks }: { href: string; asks?: boolean }) {
  const stars = useGitHubStars(href, asks);
  return (
    <Anchor href={href} target="_blank" rel="noopener noreferrer" inherit data-testid="open-source">
      <Group component="span" gap={4} wrap="nowrap" display="inline-flex" style={{ verticalAlign: 'bottom' }}>
        <CustomIconWrapper icon="tabler:brand-github" size="xs" />
        {t('Open source')}
        {stars !== undefined && (
          <Group component="span" gap={2} wrap="nowrap" display="inline-flex" c="dimmed" data-testid="github-stars">
            <CustomIconWrapper icon="tabler:star" size="xs" />
            <span aria-hidden>{numberFormat({ notation: 'compact' }).format(stars)}</span>
            <VisuallyHidden>{t('{count, plural, one {# star} other {# stars}} on GitHub', { count: stars })}</VisuallyHidden>
          </Group>
        )}
      </Group>
    </Anchor>
  );
}

/** One item of the line, after a dot unless it's the first. */
function Item({ first, children }: { first: boolean; children: ReactNode }) {
  return (
    <Text component="li" size="sm" c="dimmed">
      {!first && (
        <Text span mx={8} aria-hidden>
          ·
        </Text>
      )}
      {children}
    </Text>
  );
}

/** What to expect, from `config`, asking GitHub for the star count where `asksStars` says (github-stars.ts). */
export function TrustLine({ config = APP_CONFIG, asksStars }: { config?: AppConfig; asksStars?: boolean }) {
  const items = [t('Runs in your browser'), t('No sign-up needed'), t('Your own AI key')];
  return (
    <Stack gap={6} align="center">
      <Group component="ul" aria-label={t('What to expect')} justify="center" gap={0} m={0} p={0} style={{ listStyle: 'none' }} data-testid="trust-line">
        {items.map((item, i) => (
          <Item key={item} first={i === 0}>
            {item}
          </Item>
        ))}
        {config.githubUrl !== undefined && (
          <Item first={false}>
            <OpenSource href={config.githubUrl} asks={asksStars} />
          </Item>
        )}
      </Group>
      <BrowserNote />
    </Stack>
  );
}
