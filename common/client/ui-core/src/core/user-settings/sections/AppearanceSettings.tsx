import { Box, Center, Input, Select, Stack } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { t } from '@microquant/model/core/i18n/locale';
import { useId } from 'react';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import CustomSegmentedControl from '@microquant/ui-kit/core/custom/CustomSegmentedControl.tsx';

import {
  appearanceEditorWords,
  useAppearanceEditorStore,
} from '../../appearance/appearance-editor.ts';
import { useDefaultAppearance } from '../../appearance/AppearanceProvider.tsx';
import { useShellSlots } from '../../layouts/main-layout/ShellSlots.tsx';
import {
  SPOTLIGHT_RESULTS,
  type SpotlightResults,
} from '../../types/UserSettings.ts';
import { useUserSettings } from '../hooks/useUserSettings.ts';
import { useUserSettingsMutations } from '../hooks/useUserSettingsSaver.ts';
import { CardButton, SettingsGroup } from '../SettingsParts.tsx';
import {
  spotlightResultLabel,
  spotlightResultsLabel,
  THEMES,
  type Theme,
} from './appearance-choices.ts';
import { useTheme } from './useTheme.ts';

// The room the Theme's three choices need side by side, in rem: about 15 at any text size, with
// one to spare for a longer word in another language
const THEMES_SIDE_BY_SIDE = 17;

/**
 * Whether `width`, in pixels, is too narrow for the Theme's choices side by side, as on a phone
 * with large text. In rem, the page's root font size, which the control's own size follows, so
 * that a browser's larger text stacks the choices as soon as they'd stick out past the section.
 */
function themesStack(width: number, rootFontSize: number): boolean {
  return width > 0 && width / (rootFontSize || 16) < THEMES_SIDE_BY_SIDE;
}

/** The page's root font size, in pixels. */
const rootFontSize = () =>
  parseFloat(getComputedStyle(document.documentElement).fontSize);

// No button to the appearance's editor, for an edition that doesn't say who can edit it
const useCannotEditAppearance = () => false;

/** The theme, the search's results, and the button to the appearance's editor. */
export function AppearanceSettings() {
  const { useCanEditAppearance = useCannotEditAppearance, searchWords } =
    useShellSlots();
  const canEditAppearance = useCanEditAppearance();
  const theme = useTheme();
  const { data: userSettings } = useUserSettings();
  const { setColorScheme, setSpotlightResults } = useUserSettingsMutations();
  const { spotlightResults = 'global' } = userSettings || {};
  // The wrapper's label, Theme, names the group, as Mantine gives it the id <id>-label
  const themeId = useId();
  // The choices stack, one above the other, where they don't fit side by side
  const { ref: themeRef, width: themeWidth } = useElementSize();
  const stacked = themesStack(themeWidth, rootFontSize());

  return (
    <Stack gap={0}>
      <SettingsGroup>
        <Input.Wrapper id={themeId} label={t('Theme')} data-testid="theme">
          <Box mt={6} ref={themeRef}>
            <CustomSegmentedControl
              aria-labelledby={`${themeId}-label`}
              orientation={stacked ? 'vertical' : 'horizontal'}
              value={theme}
              onChange={(value) => {
                const picked = value as Theme;
                if (picked !== theme) {
                  setColorScheme(picked === 'system' ? undefined : picked);
                }
              }}
              data={THEMES.map(({ value, label, icon }) => ({
                label: (
                  <Center>
                    <CustomIconWrapper icon={icon} />
                    <Box ml={10} fw={400}>
                      {label}
                    </Box>
                  </Center>
                ),
                value,
              }))}
            />
          </Box>
        </Input.Wrapper>
      </SettingsGroup>
      <SettingsGroup>
        <Select
          label={searchWords?.resultsLabel ?? spotlightResultsLabel()}
          data={SPOTLIGHT_RESULTS.map((result) => ({
            value: result,
            label: spotlightResultLabel(result),
          }))}
          value={spotlightResults}
          allowDeselect={false}
          onChange={(value) => {
            if (value && value !== spotlightResults) {
              setSpotlightResults(value as SpotlightResults);
            }
          }}
          styles={{ wrapper: { maxWidth: 320 } }}
          data-testid="search-results"
        />
      </SettingsGroup>
      {/* Only for a user who can edit the appearance, whose editor takes the section's place */}
      {canEditAppearance && <EditAppearance />}
    </Stack>
  );
}

/** The button to the appearance's editor, named after what it edits. */
function EditAppearance() {
  const { fields } = useDefaultAppearance();
  const { label, description } = appearanceEditorWords(fields);
  return (
    <SettingsGroup>
      <Input.Wrapper
        label={label}
        description={description}
        inputWrapperOrder={['label', 'description', 'input']}
      >
        <Box mt="xs">
          <CardButton
            onClick={() => useAppearanceEditorStore.setState({ editing: true })}
          >
            {t('Customize')}
          </CardButton>
        </Box>
      </Input.Wrapper>
    </SettingsGroup>
  );
}
