import type { ReactNode } from 'react';
import { AppShell, Group, Title } from '@mantine/core';
import { CustomGroup } from '@microquant/ui-kit/core/custom/CustomGroup.tsx';
import CustomIconWrapper, {
  type CustomIconProps,
} from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

interface MainAsideHeaderProps {
  title: string;
  /** An icon before the title, such as the assistant's. */
  icon?: CustomIconProps['icon'];
  /** Buttons at the header's end, before the drawer's close button. */
  actions?: ReactNode;
}

/** The right drawer's title, whose close button the drawer puts at its outer top corner. */
export const MainAsideHeader = ({ title, icon, actions }: MainAsideHeaderProps) => {
  return (
    <AppShell.Section>
      <CustomGroup
        justify="space-between"
        clamped
        p="md"
        sx={(theme) => ({
          // Room for the drawer's close button
          paddingRight: `calc(${theme.spacing.md} + 36px)!important`,
          boxShadow: theme.shadows.sm,
          zIndex: 1,
        })}
      >
        <Group gap="xs" wrap="nowrap">
          {icon && <CustomIconWrapper icon={icon} size="md" />}
          <Title
            order={2}
            sx={(theme) => ({
              lineHeight: 1,
              padding: 0,
              margin: 0,
              fontWeight: 400,
              fontSize: theme.headings.sizes.h4.fontSize,
              textWrap: 'nowrap',
            })}
          >
            {title}
          </Title>
        </Group>
        {actions}
      </CustomGroup>
    </AppShell.Section>
  );
};
