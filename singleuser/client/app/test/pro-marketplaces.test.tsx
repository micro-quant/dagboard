// @vitest-environment jsdom
// Where Pro and Enterprise are sold: a link to each cloud marketplace's listing whose
// URL the paid side's marketplaces set, and Coming while none does.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Marketplace } from '../src/paid-slots.ts';
import { TierMarketplaces } from '../src/routes/ProRoute.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GCP = 'https://console.cloud.google.com/marketplace/product/microquant/dagboard';
const AWS = 'https://aws.amazon.com/marketplace/pp/prodview-dagboard';

/** Google Cloud's and AWS's marketplaces, each with its listing's URL, or none. */
const marketplaces = (gcp: string | null, aws: string | null): Marketplace[] => [
  { id: 'gcp', title: 'Google Cloud Marketplace', url: gcp },
  { id: 'aws', title: 'AWS Marketplace', url: aws },
  { id: 'azure', title: 'Azure Marketplace', url: null },
];

let element: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // Mantine reads the color scheme
  vi.stubGlobal('matchMedia', (media: string) => ({ matches: false, media, addEventListener: () => {}, removeEventListener: () => {} }));
  element = document.createElement('div');
  document.body.append(element);
  root = createRoot(element);
});

afterEach(() => {
  act(() => root.unmount());
  element.remove();
  vi.unstubAllGlobals();
});

async function show(list?: Marketplace[]) {
  await act(async () => {
    root.render(
      <MantineProvider>
        <TierMarketplaces marketplaces={list} />
      </MantineProvider>,
    );
  });
  const part = element.querySelector('[data-marketplaces]');
  return {
    text: part?.textContent,
    links: [...element.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]),
  };
}

it('says Coming while no listing is live, as in the free build, which has no marketplace', async () => {
  expect(await show()).toEqual({ text: 'Through Google Cloud Marketplace and AWS MarketplaceComing', links: [] });
  expect(await show(marketplaces(null, null))).toEqual({ text: 'Through Google Cloud Marketplace and AWS MarketplaceComing', links: [] });
});

it('links the listing whose URL is set', async () => {
  expect(await show(marketplaces(GCP, null))).toEqual({
    text: 'Through Google Cloud Marketplace',
    links: [['Google Cloud Marketplace', GCP, '_blank', 'noopener noreferrer']],
  });
});

it('links both listings once both are live', async () => {
  expect(await show(marketplaces(GCP, AWS))).toEqual({
    text: 'Through Google Cloud Marketplace and AWS Marketplace',
    links: [
      ['Google Cloud Marketplace', GCP, '_blank', 'noopener noreferrer'],
      ['AWS Marketplace', AWS, '_blank', 'noopener noreferrer'],
    ],
  });
});
