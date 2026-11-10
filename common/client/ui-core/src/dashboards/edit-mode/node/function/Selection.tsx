import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Flex, Group, Stack, Text } from '@mantine/core';
import type {
  FunctionMetadataJson,
  FunctionsMetadataJson,
} from '@microquant/contracts/shared/faasd';
import type { FunctionNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import { fromNamedDataType } from '@microquant/model/dashboards/utils/converters/named-data-type-converter';
import { fromNamedInputSpec } from '@microquant/model/dashboards/utils/converters/named-input-spec-converter';
import { extractFunctionSettings } from '@microquant/model/dashboards/utils/wrapped-dashboard-utils';
import type { CustomComboboxItem } from '@microquant/ui-kit/core/custom/CustomMultiSelect.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import CustomSelect from '@microquant/ui-kit/core/custom/CustomSelect.tsx';

import { useBackend } from '../../../../core/backend/BackendProvider.tsx';
import { listingOrg, type Scope } from '../../../../core/tenant/scope.ts';
import { useScope } from '../../../../core/tenant/TenantProvider.tsx';
import { useTipSetTrigger } from '../../../../core/tips/useTipsStore.ts';
import useAllFunctions from '../../../hooks/useAllFunctions.ts';
import {
  DEFAULT_LANGUAGE,
  languageLabel,
  languageOf,
} from '../../../../functions/brick-language.ts';
import { FunctionInfoTooltipText } from '../../../../functions/components/FunctionInfoTooltipText.tsx';
import useRuntimes from '../../../../functions/hooks/useRuntimes.ts';
import {
  BRICK_KINDS,
  brickKindOf,
  functionNameToInfo,
  isLibraryBrick,
  newFunctionPage,
  runtimeName,
  type BrickKind,
  type FunctionInfo,
} from '../../../../functions/utils/fn-utils.ts';
import { InfoTip } from '../InfoTip.tsx';

const NEW_FUNCTION = 'New Logic Brick';
const MAKE_LINK_BRICK = 'Make a Link Brick';

/**
 * The bricks a dagboard in `own`'s bucket may use, where the backend has sources side by side:
 * its own source's, the browser workspace's being the private bucket's, and the app's
 * libraries', those the scope names short among them. Every brick, where `own` is undefined.
 */
export function bricksFor(
  items: FunctionsMetadataJson['items'],
  scope: Scope,
  own: string | undefined
): FunctionsMetadataJson['items'] {
  if (own === undefined || items === undefined) return items;
  return Object.fromEntries(
    Object.entries(items).filter(
      ([id]) =>
        isLibraryBrick(functionNameToInfo(id, scope), scope) ||
        isOwnBrick(id, own, scope)
    )
  );
}

/**
 * Whether the brick `id` is of the source of the bucket `own`: one of a source the user added in
 * its namespace's bucket, and the workspace's in the private bucket. A library's isn't, whichever
 * form its id has, and nor is an id that names no brick.
 */
export function isOwnBrick(id: string, own: string, scope: Scope): boolean {
  let fnInfo: FunctionInfo;
  try {
    fnInfo = functionNameToInfo(id, scope);
  } catch {
    return false;
  }
  if (isLibraryBrick(fnInfo, scope)) return false;
  return fnInfo.type === 'source'
    ? fnInfo.bucket === own
    : own === scope.privateBucket;
}

/** A new function node of the brick `functionId`, whose metadata is `metadata`, with no fixtures. */
export function functionNodeOf(
  functionId: string,
  metadata: FunctionMetadataJson
): FunctionNode {
  return {
    type: 'function',
    functionId,
    inputs: (metadata.inputs || [])
      .map((input) => ({
        name: input.name,
        spec: { ...input.spec, fixture: undefined },
      }))
      .map(fromNamedInputSpec),
    outputs: (metadata.outputs || []).map(fromNamedDataType),
    settings: extractFunctionSettings(),
    doc: metadata.doc,
  };
}

/**
 * The picker's bricks of `kind`, in the order the list has them: the + menu's Logic Brick
 * and Link Brick each open the picker on their own kind. A brick in a language other than Python,
 * as the catalogue's `runtimes` say its runtime's, has its language's badge, such as R's.
 */
export function brickOptions(
  items: FunctionsMetadataJson['items'],
  scope: Scope,
  kind: BrickKind = 'logic',
  runtimes: Parameters<typeof languageOf>[1] = []
): CustomComboboxItem[] {
  return Object.entries(items || {})
    .filter(([, metadata]) => brickKindOf(metadata) === kind)
    .map(([id, metadata]) => {
      const fnInfo = functionNameToInfo(id, scope);
      const language = languageOf(runtimeName(metadata.runtimeEnvId), runtimes);
      return {
        value: id,
        label: fnInfo.name,
        description: metadata.doc,
        rightSection:
          language === undefined || language === DEFAULT_LANGUAGE ? (
            <FunctionInfoTooltipText fnInfo={fnInfo} />
          ) : (
            <Group gap={4} wrap="nowrap">
              <Badge size="xs" variant="light" data-testid="brick-language">
                {languageLabel(language)}
              </Badge>
              <FunctionInfoTooltipText fnInfo={fnInfo} />
            </Group>
          ),
      };
    });
}

/**
 * Whether the list has a Link Brick of the workspace's own, rather than a library's, such as the
 * examples', and whether it has a library's.
 */
export function linkBricksIn(
  items: FunctionsMetadataJson['items'],
  scope: Scope
): { own: boolean; library: boolean } {
  const links = Object.entries(items || {})
    .filter(([, metadata]) => brickKindOf(metadata) === 'link')
    .map(([id]) => isLibraryBrick(functionNameToInfo(id, scope), scope));
  return { own: links.includes(false), library: links.includes(true) };
}

/**
 * The Link Brick picker's offers while the workspace has no Link Brick of its own: make
 * one, and browse the examples', which the picker then lists, where there are some.
 */
function NoLinkBricks({
  onMake,
  onBrowse,
}: {
  onMake: () => void;
  onBrowse?: () => void;
}) {
  const { name, plural, icon } = BRICK_KINDS.link;
  return (
    <Stack gap="sm" data-tour="link-bricks-none">
      <Text size="sm">
        {t('You have no {bricks} yet. A {brick} reads from or writes to an API, a file or a database.', { bricks: plural, brick: name })}
      </Text>
      <Group gap="sm">
        <Button
          leftSection={<CustomIcon icon={icon} />}
          onClick={onMake}
          data-autofocus
        >
          {t('Make a Link Brick')}
        </Button>
        {onBrowse && (
          <Button variant="default" onClick={onBrowse}>
            {t("Browse the examples' {bricks}", { bricks: plural })}
          </Button>
        )}
      </Group>
    </Stack>
  );
}

/**
 * The brick picker, of Logic Bricks or of Link Bricks. The Logic Brick picker offers a new
 * brick, in a tab of its own. The Link Brick picker offers `onMake`, which makes one, and while
 * the workspace has none of its own, it offers that and the examples' instead of the list. Where
 * the backend has sources side by side, it lists the bricks of the source of the
 * dagboard's `bucket` and the app's libraries' only, as a dagboard may use no other source's.
 * Its first-use tips and an info icon say what it lists and what comes next. While the bricks'
 * list failed to load, with none read before, it says so, with Try again, above its offer, rather
 * than list nothing, as if there were no bricks.
 */
export function FunctionSelection({
  onSelect,
  kind = 'logic',
  onMake,
  bucket,
}: {
  onSelect: (widgetNode: FunctionNode | null) => void;
  kind?: BrickKind;
  onMake?: () => void;
  /** The dagboard's bucket, its source's namespace where the backend has sources. */
  bucket?: string;
}) {
  // global state
  const scope = useScope();
  const { workspaceSources } = useBackend();

  // state
  const {
    data: everyFunction,
    refetch: refetchAllFunctions,
    isError,
  } = useAllFunctions();
  const failed = isError && everyFunction === undefined;
  const { data: runtimes = [] } = useRuntimes(listingOrg(scope), '*', '*');
  const own = workspaceSources === undefined ? undefined : bucket;
  const allFunctions =
    everyFunction === undefined
      ? undefined
      : { ...everyFunction, items: bricksFor(everyFunction.items, scope, own) };
  const [browsing, setBrowsing] = useState(false);
  // The offers, New Logic Brick and Make a Link Brick, pick no brick: the select starts again,
  // with an empty search, so the brick made meanwhile is found as its name is typed
  const [offersTaken, setOffersTaken] = useState(0);
  const select = useRef<HTMLInputElement>(null);
  useTipSetTrigger('brick-picker');

  // effects
  useEffect(() => {
    refetchAllFunctions();
  }, [refetchAllFunctions]);
  // Browse opens the list on the examples' Link Bricks
  useEffect(() => {
    if (browsing) {
      select.current?.focus();
    }
  }, [browsing]);

  // local vars
  const links =
    kind === 'link' && allFunctions !== undefined
      ? linkBricksIn(allFunctions.items, scope)
      : undefined;
  const offer =
    kind === 'logic'
      ? {
          value: NEW_FUNCTION,
          label: t('New Logic Brick'),
          description: t('Create a new Logic Brick'),
        }
      : onMake && {
          value: MAKE_LINK_BRICK,
          label: t('Make a Link Brick'),
          description: t('Start a new one'),
        };

  if (links && !links.own && !browsing && onMake) {
    return (
      <Flex data-tour="function-widget-form">
        <Stack px={24} w="100%">
          <NoLinkBricks
            onMake={onMake}
            onBrowse={links.library ? () => setBrowsing(true) : undefined}
          />
        </Stack>
      </Flex>
    );
  }
  return (
    <Flex data-tour="function-widget-form" direction="column" gap="xs">
      {failed && (
        <Group px={24} gap="xs" wrap="nowrap" role="alert">
          <Text size="sm">
            {t("The bricks didn't load, so they aren't listed.")}
          </Text>
          <Button
            size="xs"
            variant="default"
            onClick={() => void refetchAllFunctions()}
          >
            {t('Try again')}
          </Button>
        </Group>
      )}
      <Group px={24} w="100%" gap="xs" wrap="nowrap" data-tour="brick-picker-select">
        <CustomSelect
          key={offersTaken}
          flex={1}
          ref={select}
          onChange={(functionId) => {
            if (functionId == null) {
              onSelect(null);
            } else if (functionId == NEW_FUNCTION) {
              onSelect(null);
              setOffersTaken((taken) => taken + 1);
              window.open(
                scope.links.function(newFunctionPage(scope)),
                '_blank'
              );
            } else if (functionId == MAKE_LINK_BRICK) {
              onSelect(null);
              setOffersTaken((taken) => taken + 1);
              onMake?.();
            } else {
              onSelect(
                functionNodeOf(functionId, allFunctions!.items![functionId]!)
              );
            }
          }}
          placeholder={t('{kind} ID', { kind: BRICK_KINDS[kind].name })}
          data-autofocus
          data={[
            ...(offer ? [offer] : []),
            ...brickOptions(allFunctions?.items, scope, kind, runtimes),
          ]}
        />
        <InfoTip
          label={t('More about the bricks listed')}
          text={
            kind === 'logic'
              ? t("Your Logic Bricks and the libraries', each with what it does. New Logic Brick opens a blank one in a new tab, to write it.")
              : t("Your Link Bricks and the libraries', each with what it does. A Link Brick reads from or writes to an API, a file or a database.")
          }
          testId="brick-picker-info"
        />
      </Group>
    </Flex>
  );
}
