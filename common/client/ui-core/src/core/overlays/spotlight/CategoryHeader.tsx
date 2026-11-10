import { t } from '@microquant/model/core/i18n/locale';
import { ActionIcon, Badge, Box, Group, Text, Tooltip } from '@mantine/core';
import { Spotlight } from '@mantine/spotlight';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { SPOTLIGHT_CATEGORY_ICONS } from './spotlight-categories.ts';
import type { SpotlightSearchType } from './spotlight-context.ts';

/**
 * A category's header: its name, or a View More button with how many of its results show, a Back
 * button while it's shown alone, what it says when it shows nothing, and its New button. A
 * category whose list failed to load says so, with Try again, rather than that nothing matches,
 * and has no count, since it has none to give.
 */
export const CategoryHeader = ({
  category,
  name,
  titled,
  shown,
  total,
  loading,
  onTryAgain,
  onViewMore,
  onBack,
  empty,
  newLabel,
  onNew,
}: {
  category: SpotlightSearchType;
  name: string;
  /** Whether it shows its name alone, with no View More button. */
  titled: boolean;
  /** How many of its results show. */
  shown: number;
  /** How many results it has in all. */
  total: number;
  loading: boolean;
  /** Reads its list again, given while that list failed to load. */
  onTryAgain?: () => void;
  onViewMore: () => void;
  /** Goes back to every category, while this one is shown alone. */
  onBack: (() => void) | undefined;
  /** What it says when it shows nothing. */
  empty: string;
  newLabel: string | undefined;
  onNew: (() => void) | undefined;
}) => {
  const icon = <CustomIcon icon={SPOTLIGHT_CATEGORY_ICONS[category]} />;
  return (
    <Group justify="space-between" pt="xs" pb={4} mx="md" wrap="nowrap">
      <Group wrap="nowrap">
        {titled ? (
          <Group gap="xs" wrap="nowrap">
            {icon}
            <Text fw="bold" fz="lg">
              {name}
            </Text>
          </Group>
        ) : (
          <Tooltip label={t('View More')}>
            <CustomButton
              size="sm"
              variant="subtle"
              data-category={category}
              leftSection={icon}
              onClick={onViewMore}
              rightSection={
                loading || onTryAgain ? null : (
                  <Badge
                    size="xs"
                    variant="default"
                  >{`${shown} / ${total}`}</Badge>
                )
              }
            >
              {name}
            </CustomButton>
          </Tooltip>
        )}

        {onBack && (
          <Tooltip label={t('Back to all categories')}>
            <ActionIcon
              onClick={onBack}
              aria-label={t('Back to all categories')}
            >
              <CustomIcon icon="tabler:arrow-back-up" />
            </ActionIcon>
          </Tooltip>
        )}
      </Group>

      {shown === 0 &&
        !loading &&
        (onTryAgain ? (
          <Group gap="xs" wrap="nowrap">
            <Text size="sm" c="dimmed">
              {t("Didn't load")}
            </Text>
            <CustomButton size="xs" variant="subtle" onClick={onTryAgain}>
              {t('Try again')}
            </CustomButton>
          </Group>
        ) : (
          <Spotlight.Empty>{empty}</Spotlight.Empty>
        ))}

      {onNew ? (
        // As wide as its label, which it never cuts
        <CustomButton
          miw={120}
          variant="outline"
          size="xs"
          style={{ flexShrink: 0 }}
          onClick={() => {
            onNew();
          }}
        >
          {newLabel}
        </CustomButton>
      ) : (
        <Box w={120} />
      )}
    </Group>
  );
};
