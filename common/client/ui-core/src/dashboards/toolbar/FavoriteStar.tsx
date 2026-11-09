import { t } from '@microquant/model/core/i18n/locale';
import { ActionIcon, Tooltip, type MantineSize } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

/**
 * A dagboard's star: filled and yellow on a favorite, which a click takes out of the
 * favorites, and empty and grey on another, which a click adds. Its tooltip says which, and its
 * name for a screen reader names the dagboard too where there are several, as on the home's cards.
 * Since its name says what a click does, it reports no pressed state too, which a screen reader
 * would read as "Remove from favorites, pressed". It carries `data-star`, for a card that shows it
 * only on hover, and `data-favorite` on a favorite, whose star such a card shows all the time.
 */
export function FavoriteStar({
  favorite,
  name,
  onClick,
  size = 'sm',
  tourId,
  ...position
}: {
  favorite: boolean;
  /** The dagboard's, where the page has more than one star */
  name?: string;
  onClick: () => void;
  size?: MantineSize;
  tourId?: string;
  pos?: 'absolute';
  top?: number;
  right?: number;
}) {
  const tooltip = favorite ? t('Remove from favorites') : t('Add to favorites');
  const label =
    name === undefined
      ? tooltip
      : favorite
        ? t('Remove {name} from favorites', { name })
        : t('Add {name} to favorites', { name });
  return (
    <Tooltip label={tooltip} withArrow>
      <ActionIcon
        variant="subtle"
        color={favorite ? 'yellow' : 'gray'}
        size={size}
        aria-label={label}
        data-star
        data-favorite={favorite || undefined}
        data-tour={tourId}
        onClick={onClick}
        {...position}
      >
        <CustomIcon
          icon={favorite ? 'tabler:star-filled' : 'tabler:star'}
          size="sm"
        />
      </ActionIcon>
    </Tooltip>
  );
}
