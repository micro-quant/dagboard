// The samples on the home once the workspace has a dagboard: one row, with the
// edition's chip for each sample, which opens it, All samples, which opens the gallery, and a
// × that turns Settings → Home's Show samples off, then the edition's rows of the samples of the
// sources the user added. The × leaves a line that says where to bring them
// back, until the user leaves the home, so the home stays quiet on later visits. The label is
// in the monospace font, each chip has its chart's icon, and the chips wrap on a narrow screen.
import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { ActionIcon, Anchor, Group, rem, Stack, Text, Tooltip } from '@mantine/core';
import { createStyles } from '@mantine/emotion';
import type { HomeSamples } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { Link } from '@tanstack/react-router';
import { saveHomeSettings, useHomeSettings } from './settings.ts';

const useStyles = createStyles((_theme, _params, u) => ({
  label: {
    margin: 0,
    padding: '0 4px 0 2px',
    fontFamily: 'var(--mantine-font-family-monospace)',
    fontSize: rem(11),
    fontWeight: 400,
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    [u.light]: { color: '#6B7D84' },
    [u.dark]: { color: 'var(--mantine-color-dark-2)' },
  },
}));

/** The look of a chip of the row, for the edition's chips: `chip`, the button, and `chipIcon`, its chart's icon. */
export const useSampleChipStyles = createStyles((_theme, _params, u) => ({
  chip: {
    height: rem(36),
    paddingInline: 13,
    fontSize: rem(13.5),
    fontWeight: 400,
    borderColor: 'var(--app-control-border)',
    [u.light]: { color: '#26373E', '&:hover': { borderColor: '#2F8F94', backgroundColor: '#F2F9F9', color: '#10212A' } },
    [u.dark]: { '&:hover': { borderColor: '#2F6F73', backgroundColor: 'var(--app-tint)' } },
  },
  chipIcon: {
    [u.light]: { color: '#6B7D84' },
    [u.dark]: { color: 'var(--mantine-color-dark-2)' },
  },
}));

export function SamplesRow({ samples: { gallery, Chips, Sources } }: { samples: HomeSamples }) {
  const { showSamples } = useHomeSettings();
  const [closed, setClosed] = useState(false);
  const { classes } = useStyles();

  if (!showSamples) {
    return closed ? (
      <Text size="sm" c="dimmed" role="status">
        {tNodes('Samples hidden. Bring them back in {settings}.', {
          settings: (
            <Anchor component="button" size="sm" onClick={() => openSettings('home')}>
              {t('Settings → Home')}
            </Anchor>
          ),
        })}
      </Text>
    ) : null;
  }

  const close = () => {
    setClosed(true);
    saveHomeSettings({ showSamples: false });
  };

  const row = (
    <Group component="section" aria-labelledby="home-samples" gap={8} align="center">
      <Text component="h2" id="home-samples" className={classes.label}>
        {t('Samples')}
      </Text>
      <Chips />
      <Anchor component={Link} {...gallery} fz={13.5} fw={500} px={6}>
        {t('All samples')}
      </Anchor>
      <Tooltip label={t('Hide samples')}>
        <ActionIcon variant="subtle" color="gray" size={40} radius={10} ml="auto" aria-label={t('Hide samples')} onClick={close}>
          <CustomIconWrapper icon="tabler:x" size="xs" />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
  // The sources' samples, under the row, which its × hides too
  return Sources === undefined ? (
    row
  ) : (
    <Stack gap={8}>
      {row}
      <Sources />
    </Stack>
  );
}
