// Stand-ins for react-resizable-panels, which a test file gives its pages with
// vi.mock('react-resizable-panels', () => import('./resizable-panels.tsx')). Vitest picks the node
// build of react-resizable-panels, which never lays its panels out, and the new dagboard's page
// fails without their sizes. The stand-ins show every panel.
import { forwardRef, useImperativeHandle, type PropsWithChildren } from 'react';

export const Panel = forwardRef(function Panel({ children }: PropsWithChildren, ref) {
  useImperativeHandle(ref, () => ({
    collapse: () => undefined,
    expand: () => undefined,
    getId: () => '',
    getSize: () => 50,
    isCollapsed: () => false,
    isExpanded: () => true,
    resize: () => undefined,
  }));
  return <div>{children}</div>;
});

export const PanelGroup = forwardRef(function PanelGroup({ children }: PropsWithChildren, ref) {
  useImperativeHandle(ref, () => ({ getId: () => '', getLayout: () => [], setLayout: () => undefined }));
  return <div>{children}</div>;
});

export const PanelResizeHandle = () => null;
