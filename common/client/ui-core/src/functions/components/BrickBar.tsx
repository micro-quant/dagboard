import { t } from '@microquant/model/core/i18n/locale';
import { cloneElement, useId, type ReactElement } from 'react';
import {
  Anchor,
  Badge,
  Group,
  Menu,
  Text,
  Tooltip,
  VisuallyHidden,
} from '@mantine/core';
import { openContextModal } from '@mantine/modals';
import type { FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { Crumbs } from '@microquant/ui-kit/core/common/Crumbs.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import {
  CANCEL_ICON,
  DELETE_ICON,
} from '@microquant/ui-kit/core/utils/constants.ts';

import { useBackend } from '../../core/backend/BackendProvider.tsx';
import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import useOverlayStore from '../../core/hooks/useOverlayStore.ts';
import { useScope } from '../../core/tenant/TenantProvider.tsx';
import { ShellActions } from '../../core/layouts/main-layout/header/ShellActions.tsx';
import {
  useUserSettings,
  useUserSettingsMutations,
} from '../../core/user-settings/index.ts';
import { FavoriteStar } from '../../dashboards/toolbar/FavoriteStar.tsx';
import { ToolbarButton } from '../../dashboards/toolbar/ToolbarButton.tsx';
import type { DisabledButtonState } from '../utils/disabled-buttons-util.ts';
import { appBrickIds, BRICK_KINDS, brickKindOf } from '../utils/fn-utils.ts';
import { useBrickBarStore, type BrickBarActions } from './brick-bar.ts';
import { DisabledReasons } from './DisabledReasons.tsx';

/**
 * The brick's page's top bar, on a page whose navbar takes the header's place, where the
 * header's search field held the page's name: "Your bricks / <name>", whose first part opens the
 * spotlight on its Logic Bricks, or Link Bricks for a Link Brick, then the brick's
 * buttons, its icons only, as the dagboard's toolbar has them: Run, or Stop while it
 * computes, Save, except on a read-only source's or a pinned git brick's page, Share, which opens the edition's
 * share tab for the brick where it has one, else puts the workspace's dagboards and bricks in a git repo where the edition can, and
 * ⋯, with Delete; then the header's assistant. A page with the header has none,
 * and the run section has the buttons. A Link Brick's name has its kind beside it, with the secrets
 * it reads. A saved brick's name has its star beside it, as a dagboard's has.
 */
export function BrickBar({
  functionId = '',
  metadata,
}: {
  /** The brick's id, such as `_private/times21`: empty for a new one */
  functionId?: string;
  /** The saved brick's, if any */
  metadata?: Pick<FunctionMetadataJson, 'kind' | 'secrets'>;
}) {
  // ** global state ** //
  const navbarInPlace = useLayoutStore((s) => !s.header);
  const name = useLayoutStore((s) => s.pageTitle);
  const openSpotlight = useLayoutStore((s) => s.openSpotlight);
  const actions = useBrickBarStore((s) => s.actions);
  const { bundles } = useBackend();
  const setActiveOverlay = useOverlayStore((s) => s.setActiveOverlay);

  if (!navbarInPlace) {
    return null;
  }
  return (
    <Group
      justify="space-between"
      wrap="nowrap"
      gap="xs"
      px="md"
      py={6}
      mih={41}
      flex="0 0 auto"
      style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
      data-testid="brick-bar"
    >
      <Group wrap="nowrap" gap={4} miw={0}>
        <Crumbs
          crumbs={[
            {
              key: 'bricks',
              content: (
                <Anchor
                  component="button"
                  type="button"
                  size="sm"
                  c="dimmed"
                  style={{ whiteSpace: 'nowrap' }}
                  // On their own category for a Link Brick
                  onClick={() =>
                    openSpotlight(brickKindOf(metadata) === 'link' ? 'links' : 'functions')
                  }
                >
                  {t('Your bricks')}
                </Anchor>
              ),
            },
            {
              key: 'name',
              content: (
                <Text size="sm" fw={500} truncate="end" title={name}>
                  {name}
                </Text>
              ),
            },
          ]}
        />
        {functionId !== '' && <BrickStar functionId={functionId} />}
      </Group>
      {brickKindOf(metadata) === 'link' && <LinkBadge metadata={metadata!} />}
      <Group wrap="nowrap" gap={4}>
        {actions && (
          <>
            <WithReasons state={actions.isComputing ? undefined : actions.run}>
              <ToolbarButton
                label={actions.isComputing ? t('Stop') : t('Run')}
                icon={actions.isComputing ? CANCEL_ICON : 'tabler:player-play'}
                disabled={!actions.isComputing && actions.run.isDisabled}
                onClick={actions.isComputing ? actions.onStop : actions.onRun}
                tourId="function-run"
              />
            </WithReasons>
            {actions.save && (
              <WithReasons state={actions.save}>
                <ToolbarButton
                  label={t('Save')}
                  icon="tabler:device-floppy"
                  disabled={actions.save.isDisabled}
                  loading={actions.isSaving}
                  onClick={actions.onSave}
                  tourId="function-save"
                />
              </WithReasons>
            )}
          </>
        )}
        {/* Who can open the brick where it's kept, where the edition shares with people */}
        {actions?.onShare ? (
          <ToolbarButton
            label={t('Share')}
            icon="tabler:share"
            onClick={actions.onShare}
            tourId="brick-bar-share"
          />
        ) : (
          // Where the edition puts the workspace in a git repo, as the single-user edition can
          bundles && (
            <ToolbarButton
              label={t('Share')}
              icon="tabler:share"
              tooltip={t('Share via git')}
              onClick={() => setActiveOverlay({ type: 'shareRepo' })}
              tourId="brick-bar-share"
            />
          )
        )}
        {actions && <BrickMoreMenu actions={actions} />}
        {/* The header's assistant, on a page whose navbar takes its place */}
        <ShellActions />
      </Group>
    </Group>
  );
}

// The brick's star, which the user settings keep, as a dagboard's, by its id, or by its stored id
// for a library's brick an earlier release starred. Only once they have loaded, since a click
// before then would change nothing
function BrickStar({ functionId }: { functionId: string }) {
  const brickIds = appBrickIds(useScope());
  const brick = brickIds.short(functionId);
  const { data: favorite } = useUserSettings(
    (s) =>
      s.favoriteBricks?.some((starred) => brickIds.short(starred) === brick) ??
      false
  );
  const { toggleFavoriteBrick } = useUserSettingsMutations();
  if (favorite === undefined) {
    return null;
  }
  return (
    <FavoriteStar
      favorite={favorite}
      tourId="brick-bar-star"
      onClick={() => void toggleFavoriteBrick(functionId)}
    />
  );
}

/**
 * A disabled button's reasons, such as that the code contains errors: its tooltip, which opens on
 * keyboard focus as on hover, and its description, which a screen reader reads with its name.
 * The Tooltip stays around the button while it has no reasons, only disabled, so that the button
 * isn't replaced, and doesn't lose the keyboard's focus, as it turns off or on.
 */
export function WithReasons({
  state,
  children,
}: {
  state?: DisabledButtonState;
  children: ReactElement<{ describedBy?: string }>;
}) {
  const id = useId();
  const reasons = state?.isDisabled ? state.reasons : [];
  const described = reasons.length > 0;
  return (
    <>
      <Tooltip
        label={<DisabledReasons reasons={reasons} />}
        withArrow
        disabled={!described}
        events={{ hover: true, focus: true, touch: false }}
      >
        {described ? cloneElement(children, { describedBy: id }) : children}
      </Tooltip>
      {described && (
        <VisuallyHidden id={id}>{reasons.join('. ')}</VisuallyHidden>
      )}
    </>
  );
}

// The brick's ⋯: Delete, which asks first, as the run section's Delete does
function BrickMoreMenu({ actions }: { actions: BrickBarActions }) {
  const { name, remove, isDeleting, onDelete } = actions;
  return (
    <Menu position="bottom-end" shadow="md">
      <Menu.Target>
        <ToolbarButton
          label={t('More')}
          icon="tabler:dots"
          loading={isDeleting}
          tourId="brick-bar-more"
        />
      </Menu.Target>
      <Menu.Dropdown data-tour="brick-bar-more-menu" miw={200}>
        <Menu.Item
          color="red"
          // The theme's red text, which passes AA, where the item's own is red.6
          c={remove.isDisabled ? undefined : 'var(--mantine-color-red-text)'}
          leftSection={<CustomIcon icon={DELETE_ICON} size="sm" />}
          disabled={remove.isDisabled}
          onClick={() =>
            openContextModal({
              modal: 'DeletionModal',
              title: t('Delete {name}', { name }),
              withCloseButton: false,
              innerProps: {
                message: t('This will delete the function "{name}".', { name }),
                subtitle: t("This can't be undone"),
                confirmButtonText: t('Delete'),
                onDelete,
              },
            })
          }
          data-tour="brick-more-delete"
        >
          {t('Delete brick')}
        </Menu.Item>
        {remove.isDisabled && (
          <Text size="xs" c="dimmed" px="sm" pb={6} maw={260}>
            {remove.reasons.join('. ')}
          </Text>
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

/** A Link Brick's kind, and in its tooltip what it is and the secrets it reads, by name. */
function LinkBadge({
  metadata,
}: {
  metadata: Pick<FunctionMetadataJson, 'secrets'>;
}) {
  const { name, icon } = BRICK_KINDS.link;
  const secrets = metadata.secrets ?? [];
  const label = [
    'A Logic Brick that is an API or data client.',
    ...(secrets.length > 0 ? [`It reads ${secrets.join(', ')} from its environment.`] : []),
  ].join(' ');
  return (
    <Tooltip label={label} multiline maw={280}>
      <Badge
        size="sm"
        variant="light"
        leftSection={<CustomIcon icon={icon} size="xs" />}
        style={{ flexShrink: 0 }}
        mr="auto"
        data-testid="brick-kind"
      >
        {name}
      </Badge>
    </Tooltip>
  );
}
