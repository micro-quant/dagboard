import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useState } from 'react';
import {
  Container,
  Group,
  Indicator,
  Select,
  Stack,
  Tooltip,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { modals } from '@mantine/modals';
import type { NodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { tidyTags } from '@microquant/model/dashboards/utils/tags';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { CustomMultiSelect } from '@microquant/ui-kit/core/custom/CustomMultiSelect.tsx';
import CustomTextInput from '@microquant/ui-kit/core/custom/CustomTextInput.tsx';
import CustomTooltip from '@microquant/ui-kit/core/custom/CustomTooltip.tsx';
import {
  CANCEL_ICON,
  NEW_PAGE_ID,
} from '@microquant/ui-kit/core/utils/constants.ts';

import { useBusyFocus } from '../../../core/hooks/useBusyFocus.ts';
import { useWherePicker } from '../../../core/layouts/main-layout/save-pickers.ts';
import type { SavePicker } from '../../../core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '../../../core/tenant/TenantProvider.tsx';
import { split } from '../../../core/utils/string-utils.ts';
import { isNodeFunctionOfType } from '../../../functions/utils/fn-utils.ts';
import { IconSelection } from './IconSelection.tsx';
import { dagboardNameError } from './save-dashboard-utils.ts';
import { SAVE_DASHBOARD_MODAL_ID } from './useSaveDashboard.tsx';

export function SaveDashboardForm({
  onSave,
  dashboardId,
  org,
  bucket,
  description,
  icon,
  tags,
  nodesById,
  copy = false,
  name: typed,
  inPlace = false,
  exists,
  knownTags = [],
}: {
  /**
   * `replace`: the user chose to save over the dagboard with the name there. While the promise
   * it gives is pending, the dialog shows it's saving and can't be closed.
   */
  onSave: (
    name: string,
    org: string,
    bucket: string,
    description: string,
    icon: string,
    tags: string[],
    replace: boolean
  ) => void | Promise<void>;
  dashboardId: string;
  org: string;
  bucket: string;
  description: string;
  icon: string;
  tags: string[];
  nodesById: Record<string, NodeType>;
  /** Saves a copy, under a name of its own, which starts as the dagboard's with " copy" */
  copy?: boolean;
  /** The name it starts with, as typed in the toolbar's breadcrumb */
  name?: string;
  /**
   * Saves it in its own bucket, without buckets to pick from: a backend with sources side by side
   * keeps each dagboard in its source, and refuses another source's bricks itself
   */
  inPlace?: boolean;
  /**
   * Whether the place has a dagboard with the name, which a save that makes a new dagboard asks
   * first, under another name or in another place, so as to replace none without asking.
   * A check that fails leaves it to the save, which replaces none either.
   */
  exists?: (org: string, bucket: string, name: string) => Promise<boolean>;
  /** The tags of the workspace's dagboards, which the Tags field offers besides its own */
  knownTags?: string[];
}) {
  // global state
  const scope = useScope();
  const where = useWherePicker();

  // local state
  const [showIconSelection, setShowIconSelection] = useState(false);
  // While it asks whether the place has a dagboard with the name
  const [checking, setChecking] = useState(false);
  // The place and name that have a dagboard already, which Replace it saves over
  const [taken, setTaken] = useState<string>();
  // While it saves, which waits for the bricks still running
  const [saving, setSaving] = useState(false);
  // Where the name is taken, or the save fails, the dialog stays, and Save or Replace it takes back
  // the focus
  const buttonsRef = useBusyFocus<HTMLDivElement>(checking || saving);

  // local vars
  const privateOrgAndBucket = `${scope.rootOrg}.${scope.privateBucket}`;
  // Without the edition's field for where it's saved, a dagboard is saved to the private bucket, or
  // in place
  const orgAndBucket =
    where || inPlace ? `${org}.${bucket}` : privateOrgAndBucket;

  const name =
    typed ??
    (dashboardId == NEW_PAGE_ID
      ? ''
      : copy
        ? t('{name} copy', { name: dashboardId })
        : dashboardId);

  const containsPrivateFn =
    Object.values(nodesById).find((n) =>
      isNodeFunctionOfType(n, 'private', scope)
    ) != undefined;

  // additional state
  const {
    setValues,
    setFieldError,
    clearFieldError,
    onSubmit,
    getInputProps,
    values: formValues,
  } = useForm({
    // Its tags trimmed, as one saved before the field trimmed them may not be
    initialValues: {
      bucket: orgAndBucket,
      name,
      description,
      icon,
      tags: tidyTags(tags),
    },
    validate: {
      name: (value) =>
        dagboardNameError(value) ??
        (copy && value.trim() === dashboardId
          ? t('A copy needs a name of its own')
          : null),
    },
  });
  const saveDisabled =
    !inPlace && formValues.bucket != privateOrgAndBucket && containsPrivateFn;
  const placeAndName = (orgAndBucket: string, name: string) =>
    `${orgAndBucket}/${name.trim()}`;
  const replacing =
    taken !== undefined &&
    taken === placeAndName(formValues.bucket, formValues.name);
  // Another name or place: what the name field said of the one taken no longer holds
  useEffect(() => {
    if (taken !== undefined && !replacing) {
      setTaken(undefined);
      clearFieldError('name');
    }
  }, [taken, replacing, clearFieldError]);

  // effects
  useEffect(() => {
    setValues((old) => ({
      ...old,
      name,
      bucket: orgAndBucket,
      description,
      icon,
    }));
  }, [name, orgAndBucket, description, icon, setValues]);

  // Neither Escape nor the close button closes the dialog while it saves, so that it stays until
  // the dagboard is saved, and the dagboard can't be changed meanwhile
  useEffect(() => {
    modals.updateModal({
      modalId: SAVE_DASHBOARD_MODAL_ID,
      closeOnEscape: !saving,
      withCloseButton: !saving,
    });
  }, [saving]);

  const save = async (values: typeof formValues, replace: boolean) => {
    const [to, toBucket] = split(values.bucket, '.', 2) as [string, string];
    setSaving(true);
    try {
      await onSave?.(
        values.name.trim(),
        to,
        toBucket,
        values.description,
        values.icon,
        tidyTags(values.tags),
        replace
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Container>
      <form
        onSubmit={onSubmit(async (values) => {
          const [to, toBucket] = split(values.bucket, '.', 2) as [
            string,
            string,
          ];
          const name = values.name.trim();
          // A save that makes a new dagboard asks first where the place has one with its name
          const creates =
            name !== dashboardId || to !== org || toBucket !== bucket;
          if (creates && exists !== undefined) {
            setChecking(true);
            const there = await exists(to, toBucket, name).catch(() => false);
            setChecking(false);
            if (there) {
              setTaken(placeAndName(values.bucket, name));
              setFieldError('name', takenMessage(where, values.bucket, name));
              return;
            }
          }
          await save(values, false);
        })}
      >
        <Stack>
          <CustomTextInput
            label={t('Name')}
            {...getInputProps('name')}
            data-autofocus
            autoComplete="off"
            aria-autocomplete="none"
            data-tour="save-dashboard-name-input"
            onKeyDown={(e) => {
              e.key === 'Enter' && e.preventDefault();
            }}
          />
          {where && (
            <Select
              label={where.label}
              placeholder={where.label}
              data={where.options}
              {...getInputProps('bucket')}
              onKeyDown={(e) => {
                e.key === 'Enter' && e.preventDefault();
              }}
            />
          )}
          <CustomTextInput
            label={t('Description')}
            {...getInputProps('description')}
            data-autofocus
            onKeyDown={(e) => {
              e.key === 'Enter' && e.preventDefault();
            }}
          />
          <CustomMultiSelect
            data={tidyTags([...formValues.tags, ...knownTags])}
            value={formValues.tags}
            label={t('Tags')}
            onChange={(newTags) => {
              getInputProps('tags').onChange(newTags);
            }}
            creatable
            inputProps={{
              onKeyDown: (e) => {
                e.key === 'Enter' && e.preventDefault();
              },
            }}
          />
          <Tooltip label={getInputProps('icon').value} position="bottom">
            <CustomButton
              w="100%"
              variant="default"
              onClick={() => setShowIconSelection((prev) => !prev)}
              leftIcon={
                <CustomIcon
                  icon={
                    getInputProps('icon').value || 'tabler:layout-dashboard'
                  }
                  size="lg"
                />
              }
            >
              {t('Change Icon')}
            </CustomButton>
          </Tooltip>

          {showIconSelection && (
            <IconSelection
              defaultSearch={
                dashboardId == NEW_PAGE_ID ? undefined : dashboardId
              }
              activeIcon={getInputProps('icon').value}
              onSelect={(icon) => {
                getInputProps('icon').onChange(icon);
              }}
            />
          )}
        </Stack>

        <Group ref={buttonsRef} justify="flex-end" mt="md">
          <CustomButton
            color="gray"
            leftSection={<CustomIcon icon={CANCEL_ICON} />}
            variant="outline"
            disabled={saving}
            onClick={() => modals.close(SAVE_DASHBOARD_MODAL_ID)}
          >
            {t('Cancel')}
          </CustomButton>
          {replacing && (
            <CustomButton
              color="red"
              variant="outline"
              data-tour="save-dashboard-form-replace-button"
              disabled={saveDisabled || saving}
              onClick={() => onSubmit((values) => save(values, true))()}
            >
              {t('Replace it')}
            </CustomButton>
          )}
          <CustomTooltip
            label={
              saveDisabled
                ? t('Dagboards with private Logic Bricks can only be saved in a private bucket')
                : undefined
            }
          >
            <Indicator
              color="orange"
              size={18}
              styles={{ indicator: { padding: 0 } }}
              label={<CustomIcon icon="tabler:info-small" size="sm" />}
              disabled={!saveDisabled}
            >
              <CustomButton
                data-tour="save-dashboard-form-save-button"
                type="submit"
                disabled={saveDisabled}
                loading={checking || saving}
                leftIcon={<CustomIcon icon="tabler-device-floppy" />}
              >
                {t('Save')}
              </CustomButton>
            </Indicator>
          </CustomTooltip>
        </Group>
      </form>
    </Container>
  );
}

/**
 * What the name field says where the place has a dagboard with the name: the place as the
 * edition's field for it names it, where it has one.
 */
function takenMessage(
  where: SavePicker | undefined,
  orgAndBucket: string,
  name: string
): string {
  const place = where?.options
    .flatMap((group) => group.items)
    .find((item) => item.value === orgAndBucket)?.label;
  return place === undefined
    ? t('A dagboard called {name} exists already.', { name })
    : t('{place} has a dagboard called {name} already.', { place, name });
}
