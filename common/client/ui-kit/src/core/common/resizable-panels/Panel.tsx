import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  Box,
  Card,
  Flex,
  Overlay,
  ScrollArea,
  type CardProps,
  type ScrollAreaProps,
} from '@mantine/core';
import {
  Panel as BasePanel,
  type ImperativePanelHandle,
  type PanelProps,
} from 'react-resizable-panels';

import classes from './Panel.module.css';
import {
  PanelHeader,
  type PanelAction,
  type PanelTitleOrder,
} from './PanelHeader.tsx';
import { useResizablePanelContext } from './store/ResizablePanelProvider.tsx';

interface CustomPanelProps extends PanelProps {
  panelId: string;
  withCard?: boolean;
  title?: string;
  /** The level of the title's heading, 2 unless the panel is under a level 2 heading. */
  titleOrder?: PanelTitleOrder;
  panelActions?: PanelAction[];
  withScrollArea?: boolean;
  cardProps?: CardProps;
  scrollAreaProps?: ScrollAreaProps;
  showOverlay?: boolean;
}

const PANEL_PX = 'calc(var(--mantine-spacing-md) / 2)';
const PANEL_PY = 'calc(var(--mantine-spacing-xs) / 2)';

const Panel = forwardRef<HTMLDivElement, CustomPanelProps>(
  (
    {
      children,
      panelId,
      withCard = false,
      title,
      titleOrder,
      panelActions,
      withScrollArea = false,
      minSize = 10,
      cardProps,
      scrollAreaProps,
      showOverlay,
      ...props
    },
    forwardedRef
  ) => {
    // ** global state ** //
    const panelRef = useRef<ImperativePanelHandle | null>(null);
    const registerPanel = useResizablePanelContext(
      (state) => state.registerPanel
    );
    const unregisterPanel = useResizablePanelContext(
      (state) => state.unregisterPanel
    );
    const setPanelCollapsed = useResizablePanelContext(
      (state) => state.setPanelCollapsed
    );

    // ** local state ** //
    const refCallback = useCallback(
      (panelApi: ImperativePanelHandle | null) => {
        panelRef.current = panelApi;
      },
      []
    );

    // ** local vars ** //

    // ** effects ** //
    useEffect(() => {
      if (panelRef.current) {
        registerPanel(panelId, panelRef.current);
      }
      return () => {
        unregisterPanel(panelId);
      };
    }, [panelId, registerPanel, unregisterPanel]);

    const Header = useMemo(() => {
      return (
        <Box>
          <PanelHeader
            title={title}
            titleOrder={titleOrder}
            panelActions={panelActions}
          />
        </Box>
      );
    }, [title, titleOrder, panelActions]);

    const Content = useMemo(() => {
      return (
        <Box pos="relative" style={{ flex: 1, overflow: 'auto' }}>
          {showOverlay && <Overlay />}

          {withScrollArea ? (
            <ScrollArea
              h="100%"
              className={classes.scrollareaViewport}
              classNames={{
                viewport: classes.scrollareaViewportTable,
              }}
              offsetScrollbars
              px={PANEL_PX}
              py={PANEL_PY}
              viewportRef={forwardedRef}
              {...scrollAreaProps}
            >
              {children}
            </ScrollArea>
          ) : (
            children
          )}
        </Box>
      );
    }, [children, forwardedRef, scrollAreaProps, showOverlay, withScrollArea]);

    return (
      <BasePanel
        ref={refCallback}
        id={panelId}
        collapsible
        onCollapse={() => {
          setPanelCollapsed(panelId, true);
        }}
        onExpand={() => {
          setPanelCollapsed(panelId, false);
        }}
        minSize={minSize}
        {...props}
      >
        {withCard ? (
          <Card h="100%" w="100%" radius="md" p={0} {...cardProps}>
            <Flex direction="column" h="100%">
              {Header}
              {Content}
            </Flex>
          </Card>
        ) : (
          <Flex direction="column" h="100%">
            {Header}
            {Content}
          </Flex>
        )}
      </BasePanel>
    );
  }
);
Panel.displayName = 'PanelWrapper';

export default memo(Panel);
