import { ActionIcon, useMantineTheme } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

/**
 * Go, the up arrow, grey until there's something to send. It's the primary button, in the colour
 * the appearance gives primary buttons.
 */
export function GoButton({ large, disabled, onClick }: { large: boolean; disabled: boolean; onClick: () => void }) {
  const { components, primaryColor } = useMantineTheme();
  const goColor: string = components.Button?.defaultProps?.color ?? primaryColor;
  return (
    <ActionIcon
      variant="filled"
      color={goColor}
      size={large ? 44 : 36}
      radius={large ? 12 : 10}
      aria-label={t('Go')}
      disabled={disabled}
      onClick={onClick}
    >
      <CustomIconWrapper icon="tabler:arrow-up" size={large ? 'md' : 'sm'} />
    </ActionIcon>
  );
}
