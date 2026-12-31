// The gallery's search and filters: the page's one script beside the analytics, which only the
// gallery's page loads. The build writes every card, its value of each filter and what the search
// reads that it doesn't show (vite/pages.ts' gallery), and the bar, hidden. This shows the bar, then
// hides the cards that don't match the search and each filter picked, as the visitor types and picks.
// Without it, the page shows every card and no bar.
//
// The search and filters are kept in the page's address, as ?q=, ?use=, ?topic=, ?language= and
// ?data=, so a filtered gallery can be linked and Back leaves it as it was. The address changes in
// place, with no new entry in the history for each key typed.

/** The text as the search compares it: in lower case, without accents, one space between words. */
export const searchText = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Whether `text`, as searchText writes it, has every word of `query`, in any order. */
export const matchesSearch = (text: string, query: string): boolean =>
  searchText(query).split(' ').every((word) => text.includes(word));

/** What the visitor picked: the search, and each filter's value by its name, '' for any. */
export type Picks = { q: string } & Record<string, string>;

/** Whether a card, by its data- attributes, shows for `picks`: it has each filter's value picked, and every word searched in `text`. */
export function cardShows(card: DOMStringMap, text: string, picks: Picks, filters: readonly string[]): boolean {
  return filters.every((name) => !picks[name] || (card[name] ?? '').split(' ').includes(picks[name]!)) && (!picks.q || matchesSearch(text, picks.q));
}

/** The count of the samples shown, of `total`. */
export const countText = (shown: number, total: number): string =>
  shown === total ? `${total} ${total === 1 ? 'sample' : 'samples'}` : `${shown} of ${total} ${total === 1 ? 'sample' : 'samples'}`;

/** The page's address with `picks`, leaving out the empty ones, and keeping its other parameters. */
export function pickedUrl(href: string, picks: Picks): string {
  const url = new URL(href);
  for (const [name, value] of Object.entries(picks)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  return url.href;
}

/** Shows the bar of `root` and makes it filter the gallery's cards. */
export function startGallery(root: ParentNode, location: Location, history: History): void {
  const tools = root.querySelector<HTMLElement>('[data-gallery-tools]');
  const cards = [...root.querySelectorAll<HTMLElement>('.gallery > .card')];
  if (tools === null || cards.length === 0) return;
  const search = tools.querySelector<HTMLInputElement>('input[name="q"]')!;
  const menus = [...tools.querySelectorAll<HTMLSelectElement>('select')];
  const choices = [...tools.querySelectorAll<HTMLFieldSetElement>('fieldset')];
  const filters = [...menus.map((menu) => menu.name), ...choices.map((set) => set.querySelector<HTMLInputElement>('input')!.name)];
  const count = tools.querySelector<HTMLElement>('[data-gallery-count]')!;
  const none = root.querySelector<HTMLElement>('[data-gallery-none]');
  const clears = [...root.querySelectorAll<HTMLButtonElement>('[data-gallery-clear]')];
  // Each card's text as the search reads it, once: what it shows and what its data-search adds
  const texts = new Map(cards.map((card) => [card, searchText(`${card.textContent ?? ''} ${card.dataset.search ?? ''}`)]));

  const picked = (): Picks => {
    const picks: Picks = { q: search.value.trim() };
    for (const menu of menus) picks[menu.name] = menu.value;
    for (const set of choices) {
      const chosen = set.querySelector<HTMLInputElement>('input:checked');
      picks[set.querySelector('input')!.name] = chosen?.value ?? '';
    }
    return picks;
  };

  const show = (picks: Picks) => {
    let shown = 0;
    for (const card of cards) {
      const visible = cardShows(card.dataset, texts.get(card)!, picks, filters);
      card.hidden = !visible;
      if (visible) shown += 1;
    }
    count.textContent = countText(shown, cards.length);
    const filtered = Object.values(picks).some(Boolean);
    clears[0]!.hidden = !filtered || shown === 0;
    if (none !== null) none.hidden = shown > 0;
  };

  const update = () => {
    const picks = picked();
    show(picks);
    history.replaceState(history.state, '', pickedUrl(location.href, picks));
  };

  // What the address picked, where the bar has it
  const params = new URL(location.href).searchParams;
  search.value = params.get('q') ?? '';
  for (const menu of menus) {
    const value = params.get(menu.name) ?? '';
    if ([...menu.options].some((option) => option.value === value)) menu.value = value;
  }
  for (const set of choices) {
    const value = params.get(set.querySelector('input')!.name) ?? '';
    const input = [...set.querySelectorAll<HTMLInputElement>('input')].find((option) => option.value === value);
    if (input !== undefined) input.checked = true;
  }

  tools.addEventListener('input', update);
  tools.addEventListener('change', update);
  for (const clear of clears) {
    clear.addEventListener('click', () => {
      search.value = '';
      for (const menu of menus) menu.value = '';
      for (const set of choices) set.querySelector<HTMLInputElement>('input[value=""]')!.checked = true;
      update();
      search.focus();
    });
  }
  tools.hidden = false;
  show(picked());
}

if (typeof document !== 'undefined') startGallery(document, window.location, window.history);
