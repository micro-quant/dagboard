import { t } from '@microquant/model/core/i18n/locale';
import { Fragment, memo, type ReactNode } from 'react';
import { Alert, Anchor, Group, Space, Spoiler, Text } from '@mantine/core';
import { shortErrorMessage } from '@microquant/model/dashboards/utils/converters/error-converter';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { removeOrgPrefix } from '../../functions/utils/fn-utils.ts';
import { useDagErrorsByNodeId } from '../edit-mode/node/hooks/useDagErrorsByNodeId.ts';
import { useShowInGraph } from '../graph/show-in-graph.ts';
import { useDagboardContext } from '../providers/DagboardProvider/DagboardProvider.tsx';
import {
  clearSelectionLabel,
  selectionOf,
  useClearSelection,
  type Selection,
} from '../widgets/failed-brick.ts';

/**
 * The width of the dagboard's view, which a report sets: its page keeps its paper's width, wider
 * than a phone's screen, so the dagboard scrolls sideways to it. The banner above the page keeps
 * the view's width, so its text wraps where it can be read without scrolling sideways.
 */
export const VIEW_WIDTH = '--dagboard-view-width';

function ErrorWarning() {
  // global state
  const errorsByNodeId = useDagErrorsByNodeId();
  const dagComputeErrorMessage = useDagboardContext(
    (s) => s.computeErrorMessage
  );
  const nodesById = useDagboardContext((s) => s.nodesById);
  const edges = useDagboardContext((s) => s.edges);
  const clearSelection = useClearSelection();
  const nodeRunStates = useDagboardContext((s) => s.nodeRunStates);
  const inspect = useDagboardContext((s) => s.inspect);
  // Where the page can show the graph
  const showInGraph = useShowInGraph();

  // local vars
  const showAlertsDueToComputeError = dagComputeErrorMessage !== null;
  const showAlertsDueToNodes = Object.keys(errorsByNodeId).length > 0;
  let firstError: ReactNode;
  const otherErrors: ReactNode[] = [];

  // The selection the first failed node reads, such as a range too short for it, which a click
  // clears
  let selection: Selection | undefined;

  Object.entries(errorsByNodeId).forEach(([nodeId, error], i) => {
    const node = nodesById[+nodeId];
    const nodeLabel =
      node?.type === 'function' ? removeOrgPrefix(node.functionId) : node?.label;
    // Each node's line is a link that shows it in the graph
    const name = `${nodeId} ${nodeLabel}`;
    const line = (
      <Fragment key={i}>
        {showInGraph && node ? (
          <Anchor
            component="button"
            fw="600"
            inherit
            // Left, as the line's text is, where a long name wraps
            ta="left"
            title={t('Show in graph')}
            onClick={() => showInGraph([+nodeId])}
            data-tour="dagboard-error-node-link"
            data-node-id={nodeId}
          >
            {name}
          </Anchor>
        ) : (
          <Text span fw="600">
            {name}
          </Text>
        )}
        {/* A ValueError's text alone, which its details keep with its stack trace */}
        <Text span>{`: ${shortErrorMessage(error)}`}</Text>
      </Fragment>
    );
    if (i === 0) {
      firstError = line;
      selection = selectionOf(+nodeId, nodesById, edges);
    } else {
      otherErrors.push(line);
    }
  });

  // the side panel has the first failed node's error details and logs, the first of
  // those with an error, or else any, as when the run itself failed
  const failedIds = Object.keys(nodeRunStates)
    .map((id) => parseInt(id))
    .filter((id) => nodeRunStates[id] === 'failed');
  const firstFailed =
    Object.keys(errorsByNodeId)
      .map((id) => parseInt(id))
      .find((id) => failedIds.includes(id)) ?? failedIds[0];
  const onShowDetails =
    firstFailed !== undefined
      ? () => inspect({ nodeId: firstFailed })
      : undefined;
  // The failed nodes in the graph, the first selected
  const onShowInGraph =
    showInGraph && firstFailed !== undefined
      ? () =>
          showInGraph([
            firstFailed,
            ...failedIds.filter((id) => id !== firstFailed),
          ])
      : undefined;

  if (showAlertsDueToComputeError) {
    return (
      <ErrorWarningAlert
        onShowDetails={onShowDetails}
        onShowInGraph={onShowInGraph}
      >
        {dagComputeErrorMessage}
      </ErrorWarningAlert>
    );
  } else if (showAlertsDueToNodes) {
    return (
      <ErrorWarningAlert
        onShowDetails={onShowDetails}
        onShowInGraph={onShowInGraph}
        selection={selection}
        onClearSelection={clearSelection}
      >
        {firstError}

        <Space h="sm" />

        {otherErrors.length > 0 && (
          <>
            <Spoiler
              maxHeight={0}
              // The errors it shows, which the first isn't among
              showLabel={t(
                '{count, plural, one {Show # more error} other {Show # more errors}}',
                { count: otherErrors.length }
              )}
              hideLabel={t('Hide')}
            >
              {otherErrors.map((e) => e)}
            </Spoiler>
            {/* A gap between its button and the actions under it: they're all about 20 px
                tall, so right on top of each other they'd fail WCAG's 24 px target spacing */}
            <Space h="xs" />
          </>
        )}
      </ErrorWarningAlert>
    );
  } else {
    return null;
  }
}

const ErrorWarningAlert = memo(
  ({
    children,
    onShowDetails,
    onShowInGraph,
    selection,
    onClearSelection,
  }: {
    children: ReactNode;
    onShowDetails?: () => void;
    onShowInGraph?: () => void;
    selection?: Selection;
    onClearSelection?: (selection: Selection) => void;
  }) => {
    return (
      <Alert
        // A long brick name, such as microquant/examples/feeds.mock.sector_returns, breaks where
        // it must, inside the alert's body, which would otherwise grow to the name's width and
        // have its text cut at the right on a phone
        styles={{
          title: { marginBottom: 0 },
          root: { padding: '8px' },
          body: { minWidth: 0 },
          message: { overflowWrap: 'anywhere' },
        }}
        icon={<CustomIcon icon="tabler:alert-circle" />}
        title={t('Error')}
        color="red"
        // The links in the logo's teal of light pages (theme.css), as the primary's own is 4.34:1
        // on the alert's tint, under AA
        sx={(_theme, u) => ({
          [u.light]: {
            '& .mantine-Anchor-root': {
              color: 'var(--app-key, var(--mantine-color-anchor))',
            },
          },
        })}
        mx="14.4px"
        my="xs"
        maw={`calc(var(${VIEW_WIDTH}, 100%) - 2 * 14.4px)`}
        className="display-none-during-browser-print"
      >
        {children}
        {(onShowDetails || onShowInGraph || selection) && (
          <Group gap="md">
            {/* The way back from a selection the brick can't use */}
            {selection && onClearSelection && (
              <Anchor
                component="button"
                size="sm"
                onClick={() => onClearSelection(selection)}
                data-tour="dagboard-error-clear-selection"
              >
                {clearSelectionLabel(selection)}
              </Anchor>
            )}
            {onShowDetails && (
              <Anchor
                component="button"
                size="sm"
                onClick={onShowDetails}
                data-tour="dagboard-error-details-button"
              >
                {t('Show details and logs')}
              </Anchor>
            )}
            {/* The graph, with the failed nodes selected and in view */}
            {onShowInGraph && (
              <Anchor
                component="button"
                size="sm"
                onClick={onShowInGraph}
                data-tour="dagboard-error-graph-button"
              >
                {t('Show in graph')}
              </Anchor>
            )}
          </Group>
        )}
      </Alert>
    );
  }
);

ErrorWarningAlert.displayName = 'ErrorWarningAlert';

export default memo(ErrorWarning);
