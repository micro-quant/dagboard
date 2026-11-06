// The sidebar's icons: the helper that draws one, and the icons both the sidebar and its rail show.
import CustomIconWrapper, { type CustomIconProps } from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

export const LEARN_MORE_ICON = 'tabler:help-circle';
export const SETTINGS_ICON = 'tabler:settings';

/** An icon, small in the sidebar and medium in the rail, in the colour given or the text's. */
export const icon = (name: CustomIconProps['icon'], size: 'sm' | 'md' = 'sm', color?: string) => <CustomIconWrapper icon={name} size={size} color={color} />;
