import { t } from '@microquant/model/core/i18n/locale';
import { memo, Suspense, useLayoutEffect, useRef, useState } from 'react';
import {
  Anchor,
  Box,
  Group,
  LoadingOverlay,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { generateDefault } from '@microquant/model/core/utils/default-data-util';
import type {
  ErrorValue,
  WidgetNodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import type {
  AnyVariable,
  NamedVariable,
  VarToProps,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { RenderingError } from '@microquant/model/dashboards/types/RenderingError';
import {
  errorCodeToErrorColor,
  shortErrorMessage,
} from '@microquant/model/dashboards/utils/converters/error-converter';
import { widgetKindOf } from '@microquant/model/dashboards/widgets/WidgetRegistry';
import { CommonInjectedStylesWrapper } from '@microquant/ui-kit/core/common/CommonInjectedStylesWrapper.tsx';
import AppErrorBoundry from '@microquant/ui-kit/core/custom/CustomErrorBoundry.tsx';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { useCrashReport } from '../../core/common/crash-batch.ts';
import { useIsLayoutMode } from '../edit-mode/useIsLayoutMode.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import {
  clearSelectionLabel,
  useClearSelection,
  useFailedBrick,
} from './failed-brick.ts';
import { UnknownWidget } from './UnknownWidget.tsx';
import {
  errorFit,
  lineHeightOf,
  MAX_MESSAGE_LINES,
} from './widget-error-fit.ts';
import { useWidgetRegistry } from './widgetRegistry.ts';

type WidgetValues = VarToProps<AnyVariable[]>;

/** The value the node has for a variable, if any. */
const valueIn = (values: NamedVariable[] | null, variable: AnyVariable) =>
  values?.find((value) => value.name === variable.name)?.value;

/**
 * The widget's variables' values by name: each one's own, else its default, else its type's empty
 * value.
 */
function byName<V extends AnyVariable>(
  variables: readonly V[],
  valueOf: (variable: V) => unknown
): WidgetValues {
  const byName: Record<string, unknown> = {};
  for (const variable of variables) {
    const value = valueOf(variable);
    byName[variable.name] =
      value !== undefined
        ? value
        : variable.defaultValue !== undefined
          ? variable.defaultValue
          : generateDefault(variable.type, variable.container);
  }
  return byName as WidgetValues;
}

// Memoised, since its widget draws again whenever it renders: a chart redraws, so it renders only
// as its own values change, not as the widget around it does
export const WidgetComponent = memo(function WidgetComponent({
  widget,
  nodeId,
  disabled = false,
  required = false,
  error,
  values,
  onWidgetUpdate,
}: {
  widget: WidgetNodeType;
  /** Its node's id, with which an error names the brick that failed */
  nodeId?: number;
  disabled?: boolean;
  required?: boolean;
  error?: ErrorValue;
  values: NamedVariable[] | null;
  onWidgetUpdate?: (value: NamedVariable[]) => void;
}) {
  const isRootDagboard = useDagboardContext((s) => s.isRootDagboard);
  const appWidget = useWidgetRegistry().get(
    widgetKindOf(widget),
    widget.subType
  );
  const widgetConfig = appWidget?.config;
  const valueKeys = new Set(values?.map((value) => value.name) || []);
  const unsetInput = widgetConfig?.inputs?.find(
    ({ name }) => !valueKeys.has(name!)
  );
  const cssString =
    (widget.settings.find((it) => it.name == 'CSS')?.value as string) || '';
  const isVizWidget = widgetConfig?.kind == 'visualization';
  const isLayoutMode = useIsLayoutMode() && isRootDagboard;
  // A screen reader says that it couldn't be drawn, by its label, else by its kind, as an
  // input widget's label may be blank, and a widget may have none
  const crash = useCrashReport(widget.label?.trim() || widget.subType);
  // the frame shows a visualization's label
  const unknownWidget = (
    <UnknownWidget
      subType={widget.subType}
      label={widget.type == 'inpWidget' ? widget.label : undefined}
    />
  );

  if (widget.unknown || appWidget == undefined) {
    return unknownWidget;
  }

  const LazyComp = appWidget.Component;

  if (error != undefined && isVizWidget) {
    return <WidgetError nodeId={nodeId} error={error} />;
  }

  if (unsetInput && isVizWidget) {
    return (
      <Stack h="100%" align="center" justify="center" gap={0}>
        {/* Edit mode's only sign of the brick's type, so a screen reader says it too */}
        {isLayoutMode && (
          <Box
            component="span"
            role="img"
            aria-label={widget.subType}
            display="inline-flex"
          >
            <CustomIcon icon={widgetConfig!.icon} size="xl" />
          </Box>
        )}
      </Stack>
    );
  }

  return (
    <AppErrorBoundry
      onCatch={crash.crashed}
      onRecover={crash.recovered}
      alternative={(error) => (
        <Stack justify="center" align="center" h="100%" w="100%" gap="xs">
          <CustomIcon icon="tabler:alert-triangle" />
          <Title order={4} styles={{ root: { color: 'red' } }}>
            {t("Couldn't draw the widget")}
          </Title>
          {error instanceof RenderingError ? (
            <Title
              order={6}
              styles={{ root: { color: 'gray' } }}
              sx={{ maxWidth: '80%', textAlign: 'center' }}
            >
              {error.renderMsg}
            </Title>
          ) : null}
        </Stack>
      )}
    >
      <CommonInjectedStylesWrapper
        cssString={cssString}
        style={{ height: '100%', width: '100%' }}
      >
        {/* <Component {...{ widget, disabled, values, onWidgetUpdate }} /> */}

        <Suspense
          fallback={isVizWidget ? <LoadingOverlay visible m="-md" /> : null}
        >
          <LazyComp
            {...{
              label: widget.label,
              inputs: byName(widget.inputs, (variable) => valueIn(values, variable)),
              outputs: byName(widget.outputs, (variable) => valueIn(values, variable)),
              settings: byName(widget.settings, (variable) => variable.value),
              disabled,
              required,
              onWidgetUpdate: (outputs: WidgetValues) => {
                // The widget gives each output a value of the output's own type
                const namedVars = widget.outputs.map(
                  (output) =>
                    ({ ...output, value: outputs[output.name] }) as NamedVariable
                );
                onWidgetUpdate?.(namedVars);
              },
            }}
          />
        </Suspense>
      </CommonInjectedStylesWrapper>
    </AppErrorBoundry>
  );
});

/**
 * Why a visualization has no values: the error of the brick that failed, as it explains it,
 * which brick, and, where the brick reads a selection, such as a chart's range too short for it, a
 * click that clears it. Its details and logs, with the stack trace, are in the inspection drawer. In a
 * short card, the message keeps whole lines, and the brick's line goes first, then the message's
 * extra lines; its full text is in the title.
 */
function WidgetError({ nodeId, error }: { nodeId?: number; error: ErrorValue }) {
  const failed = useFailedBrick(nodeId);
  const clearSelection = useClearSelection();
  const inspect = useDagboardContext((s) => s.inspect);
  // An input left empty is the viewer's to fill in, rather than an error of the brick's
  const message = failed?.emptyInput
    ? t('Fill in {input} to see this.', { input: failed.emptyInput })
    : shortErrorMessage(failed?.error ?? error);
  const brick = failed && t('Logic Brick "{name}" failed', { name: failed.name });
  const selection = failed?.selection;
  const { ref, iconRef, messageRef, brickRef, linksRef, fit } =
    useErrorFit();
  return (
    <Stack
      ref={ref}
      // "safe" keeps the icon in the card where its error doesn't fit
      justify="safe center"
      align="center"
      h="100%"
      w="100%"
      gap={ERROR_GAP}
      p="xs"
      style={{ overflow: 'hidden' }}
      title={brick ? `${brick}: ${message}` : message}
      data-tour="widget-error"
    >
      <Box ref={iconRef} style={NO_SHRINK} display="flex">
        <CustomIcon
          icon="tabler:alert-triangle"
          color={errorCodeToErrorColor(error.code)}
        />
      </Box>
      <Text
        ref={messageRef}
        size="sm"
        ta="center"
        lineClamp={fit.lines}
        style={WRAPPED_TEXT}
        data-lines={fit.lines}
      >
        {message}
      </Text>
      {brick && (
        <Text
          ref={brickRef}
          size="xs"
          c="dimmed"
          ta="center"
          lineClamp={1}
          style={WRAPPED_TEXT}
          display={fit.brick ? undefined : 'none'}
        >
          {brick}
        </Text>
      )}
      {failed && (
        // Buttons, which a PDF leaves out
        <Group
          ref={linksRef}
          gap="md"
          justify="center"
          style={NO_SHRINK}
          className="report-screen-only"
        >
          {selection && (
            <Anchor
              component="button"
              size="sm"
              onClick={() => clearSelection(selection)}
              data-tour="widget-error-clear-selection"
            >
              {clearSelectionLabel(selection)}
            </Anchor>
          )}
          <Anchor
            component="button"
            size="sm"
            onClick={() => inspect({ nodeId: failed.nodeId })}
          >
            {t('Show details and logs')}
          </Anchor>
        </Group>
      )}
    </Stack>
  );
}

/** The gap between the lines of a widget's error, in pixels */
const ERROR_GAP = 4;

/** For what's always as tall as its content: what fits is chosen by `useErrorFit` */
const NO_SHRINK = { flexShrink: 0 } as const;
/**
 * An error's text breaks a word too long for the card, such as a URL, where it has to: centered, a
 * line wider than the card would lose both of its ends.
 */
const WRAPPED_TEXT = { ...NO_SHRINK, overflowWrap: 'anywhere' } as const;

/**
 * The refs of a widget's error's parts, and what of it fits in the card, measured after each render,
 * as its text may have changed, and as the card's size changes.
 */
function useErrorFit() {
  const ref = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLDivElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const brickRef = useRef<HTMLParagraphElement>(null);
  const linksRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ lines: MAX_MESSAGE_LINES, brick: true });

  const measure = useRef(() => {});
  measure.current = () => {
    const card = ref.current;
    const text = messageRef.current;
    if (card === null || text === null) return;
    const style = getComputedStyle(card);
    const lineHeight = lineHeightOf(text);
    const links = linksRef.current;
    const brick = brickRef.current;
    const next = errorFit({
      available:
        card.clientHeight -
        (parseFloat(style.paddingTop) || 0) -
        (parseFloat(style.paddingBottom) || 0),
      fixed:
        (iconRef.current?.offsetHeight ?? 0) +
        ERROR_GAP +
        (links === null ? 0 : ERROR_GAP + links.offsetHeight),
      gap: brick === null ? 0 : ERROR_GAP,
      lineHeight,
      brickHeight: brick === null ? 0 : lineHeightOf(brick),
      // Its whole text, whatever its clamp shows
      lines: Math.round(text.scrollHeight / lineHeight),
    });
    // The same fit keeps the state, so the render it causes is the last
    setFit((old) =>
      old.lines === next.lines && old.brick === next.brick ? old : next
    );
  };

  useLayoutEffect(() => measure.current());
  useLayoutEffect(() => {
    const card = ref.current;
    if (card === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure.current());
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  return { ref, iconRef, messageRef, brickRef, linksRef, fit };
}
