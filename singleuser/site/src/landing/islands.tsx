// Makes the landing page's interactive sections live: React takes over the markup that the build
// rendered into each. landing.ts loads this once the visitor scrolls, so the hero needs none of it.
import { hydrateRoot } from 'react-dom/client';
import { ISLANDS, type IslandName } from './island-list.ts';

for (const element of document.querySelectorAll<HTMLElement>('[data-island]')) {
  const Section = ISLANDS[element.dataset.island as IslandName];
  hydrateRoot(element, <Section />);
}
