import { forwardRef, type MouseEventHandler, type ReactNode } from 'react';
import {
  Center,
  Group,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
  useMatches,
} from '@mantine/core';
import { Spotlight, type SpotlightActionData } from '@mantine/spotlight';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import useAppRouter from '../../hooks/useAppRouter.tsx';
import classes from './SpotlightAction.module.css';

export type CustomSpotlightAction = SpotlightActionData & {
  favorite?: boolean;
  label: string;
  target?: string;
  /** A brick's inputs and outputs, in one line, cut short where it's long, with all of it in its tooltip. */
  signature?: string;
} & ({ onTrigger: () => void } | { href: string });

export const SpotlightAction = ({
  label,
  description,
  leftSection,
  rightSection,
  signature,
  ...other
}: CustomSpotlightAction) => {
  // ** props ** //
  const isAnchor = 'href' in other;

  // ** global state **

  // ** local state ** //
  const isSmallScreen = useMatches({
    base: true,
    sm: false,
  });

  // ** local vars ** //
  const Children = (
    <Group wrap="nowrap" justify="space-between" w="100%">
      <Group wrap="nowrap" w="100%">
        {leftSection && <Center>{leftSection}</Center>}

        {/* A brick's row has its signature, and no label on its right, so it takes the row's width,
            from no width, so the list's scroll area doesn't widen to its signature's */}
        <Stack
          gap={0}
          {...(signature
            ? { w: 0, style: { flex: 1 } }
            : { w: 'min(90%, 400px)' })}
        >
          <Text truncate="end">{label}</Text>

          {description && !isSmallScreen && (
            <Text c="dimmed" size="xs" lineClamp={2}>
              {description}
            </Text>
          )}

          {signature && (
            <Tooltip label={signature} multiline maw={480}>
              <Text
                c="dimmed"
                size="xs"
                ff="monospace"
                truncate="end"
                data-testid="brick-signature"
              >
                {signature}
              </Text>
            </Tooltip>
          )}
        </Stack>
        {!!other.favorite && <CustomIcon icon="tabler:star" size="xs" />}
      </Group>

      {rightSection && !isSmallScreen && rightSection}
    </Group>
  );

  if (isAnchor) {
    return (
      <Spotlight.Action
        component={AnchorComponent}
        className={classes.action}
        w="100%"
        styles={{
          action: {
            padding: 0,
          },
        }}
        label={label}
        closeSpotlightOnTrigger={other.closeSpotlightOnTrigger}
        // this is needed b/c the elements are not truely polymorphic (see: https://github.com/orgs/mantinedev/discussions/5404)
        {...{ href: other.href, target: other.target }}
      >
        {Children}
      </Spotlight.Action>
    );
  } else {
    return (
      <Spotlight.Action
        component={ButtonComponent}
        className={classes.action}
        w="100%"
        styles={{
          action: {
            padding: 0,
          },
        }}
        label={label}
        closeSpotlightOnTrigger={other.closeSpotlightOnTrigger}
        // this is needed b/c the elements are not truely polymorphic (see: https://github.com/orgs/mantinedev/discussions/5404)
        {...{ onTrigger: other.onTrigger }}
      >
        {Children}
      </Spotlight.Action>
    );
  }
};

const genCommonProps = (label: string) => ({
  'data-tour': `spotlight-action-${label}`,
  w: '100%',
  px: 'md',
  py: 'sm',
});

const ButtonComponent = forwardRef<
  HTMLButtonElement,
  {
    label?: string;
    onTrigger: () => void;
    children: ReactNode;
    /** The click handler that Spotlight's polymorphic action passes, which runs before onTrigger */
    onClick?: MouseEventHandler<HTMLButtonElement>;
  }
>(({ label, onTrigger, children, onClick, ...props }, ref) => {
  return (
    <UnstyledButton
      {...props}
      ref={ref}
      onClick={(e) => {
        onClick?.(e);
        onTrigger();
      }}
      {...genCommonProps(label || '')}
    >
      {children}
    </UnstyledButton>
  );
});
ButtonComponent.displayName = 'ButtonComponent';

const AnchorComponent = forwardRef<
  HTMLAnchorElement,
  {
    children: ReactNode;
    href: string;
    label: string | undefined;
    target?: string;
    /** The click handler that Spotlight's polymorphic action passes, which runs before the navigation */
    onClick?: MouseEventHandler<HTMLAnchorElement>;
  }
>(({ children, href, label, target, onClick, ...props }, ref) => {
  const { push } = useAppRouter();

  return (
    <UnstyledButton
      {...props}
      ref={ref}
      onClick={(e) => {
        onClick?.(e);
        if (target !== '_blank') {
          e.preventDefault(); // used to stop normal nav
          push(href);
        }
      }}
      target={target}
      href={href}
      component="a"
      {...genCommonProps(label || '')}
    >
      {children}
    </UnstyledButton>
  );
});
AnchorComponent.displayName = 'AnchorComponent';
