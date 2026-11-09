// @vitest-environment jsdom
// A Viz Brick with no value for its input yet: edit mode shows its type's icon alone, an image
// named by the type, and view mode shows nothing.
import { forwardRef } from 'react';
import type { WidgetNodeType } from '@microquant/model/dashboards/types/DashboardWrapper';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DefaultAppearance } from '../../core/appearance/Appearance.types.ts';
import { renderWithAppearance } from '../../core/appearance/render-with-appearance.tsx';
import { WidgetComponent } from './WidgetComponent.tsx';

let layoutMode = true;

vi.mock('../providers/DagboardProvider/DagboardProvider.tsx', () => ({
  useDagboardContext: (selector: (state: unknown) => unknown) =>
    selector({ isRootDagboard: true, inspect: () => {} }),
}));
vi.mock('../edit-mode/useIsLayoutMode.ts', () => ({
  useIsLayoutMode: () => layoutMode,
}));
vi.mock('./widgetRegistry.ts', () => ({
  useWidgetRegistry: () => ({
    get: () => ({
      config: {
        kind: 'visualization',
        icon: 'tabler:chart-line',
        inputs: [{ name: '' }],
      },
      Component: () => null,
    }),
  }),
}));
// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return <svg aria-hidden="true" />;
  }),
}));

const DEFAULTS: DefaultAppearance = {
  fields: [],
  branding: {
    name: 'Edition',
    title: 'Edition Studio',
    logo: { light: '/light.svg', dark: '/dark.svg' },
  },
};

const widget = {
  type: 'vizWidget',
  subType: 'Line Chart',
  settings: [],
} as unknown as WidgetNodeType;

let unmount = () => {};

afterEach(() => {
  unmount();
  layoutMode = true;
});

/** The names of the images that an unset Viz Brick shows. */
async function imagesOf() {
  const rendered = await renderWithAppearance(
    <WidgetComponent widget={widget} nodeId={1} values={[]} />,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;
  return [...rendered.container.querySelectorAll('[role="img"]')].map(
    (image) => image.getAttribute('aria-label')
  );
}

describe('an unset Viz Brick', () => {
  it('is an image named by its type in edit mode, where its icon is all it shows', async () => {
    expect(await imagesOf()).toEqual(['Line Chart']);
  });

  it('shows nothing in view mode', async () => {
    layoutMode = false;
    expect(await imagesOf()).toEqual([]);
  });
});
