// The landing page's interactive sections, by the name that their element's data-island has: the
// build renders each (Landing.tsx), and the browser takes it over (islands.tsx).
import type { ComponentType } from 'react';
import { Developers } from './Developers.tsx';
import { HowItWorks } from './HowItWorks.tsx';

export const ISLANDS = { how: HowItWorks, developers: Developers } satisfies Record<string, ComponentType>;

export type IslandName = keyof typeof ISLANDS;
