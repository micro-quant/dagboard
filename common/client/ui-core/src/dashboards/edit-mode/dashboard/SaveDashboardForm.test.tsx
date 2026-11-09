// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act, forwardRef } from 'react';
import { modals } from '@mantine/modals';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import type { DefaultAppearance } from '../../../core/appearance/Appearance.types.ts';
import { renderWithAppearance } from '../../../core/appearance/render-with-appearance.tsx';
import {
  blurWhenDisabled,
  focusFromKeyboard,
  stopBlurring,
} from '../../../core/hooks/useBusyFocus.testing.ts';
import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../../../core/layouts/main-layout/ShellSlots.tsx';
import { SaveDashboardForm } from './SaveDashboardForm.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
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

let unmount: (() => void) | undefined;

beforeEach(() => {
  // The tags' picker watches its scroll area's size
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
});

afterEach(() => {
  stopBlurring();
  unmount?.();
  unmount = undefined;
});

/**
 * Renders the form for a dagboard in `bucket` of the render's scope, whose root org is `acme` and
 * private bucket `home`, with the edition's `slots` and the `name` typed for it, and submits it.
 * Resolves to the form's text and what it saved.
 */
async function saveWith(
  slots: ShellSlots,
  bucket: string,
  inPlace = false,
  name?: string,
  exists?: (org: string, bucket: string, name: string) => Promise<boolean>,
  onSave: Mock<(...args: unknown[]) => void | Promise<void>> = vi.fn()
) {
  const rendered = await renderWithAppearance(
    <ShellSlotsProvider slots={slots}>
      <SaveDashboardForm
        onSave={onSave}
        dashboardId="Prices"
        org="acme"
        bucket={bucket}
        description="Daily prices"
        icon="tabler:chart-line"
        tags={[]}
        nodesById={{}}
        inPlace={inPlace}
        name={name}
        exists={exists}
      />
    </ShellSlotsProvider>,
    { defaults: DEFAULTS }
  );
  unmount = rendered.unmount;

  const save = [...rendered.container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Save'
  );
  await act(async () => save?.click());
  const labels = [...rendered.container.querySelectorAll('label')].map(
    (label) => label.textContent
  );
  const replace = () =>
    rendered.container.querySelector<HTMLButtonElement>(
      "[data-tour='save-dashboard-form-replace-button']"
    );
  const button = (label: string) =>
    [...rendered.container.querySelectorAll('button')].find(
      (b) => b.textContent === label
    )!;
  return {
    text: rendered.container.textContent,
    labels,
    onSave,
    replace,
    button,
  };
}

const SPACES: ShellSlots = {
  savePickers: {
    useWhere: () => ({
      label: 'Space',
      options: [
        {
          group: 'team',
          items: [{ label: 'Team space', value: 'acme.shared' }],
        },
      ],
    }),
  },
};

describe("the dagboard's save form", () => {

  it('stays open while the save waits, as for the bricks still running, and shows it is saving until it ends', async () => {
    let done!: () => void;
    const onSave = vi.fn(
      () => new Promise<void>((resolve) => (done = resolve))
    );
    const update = vi.spyOn(modals, 'updateModal');
    const { button } = await saveWith({}, 'home', false, 'Beta', undefined, onSave);

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(button('Save').dataset.loading).toBe('true');
    expect(button('Cancel').disabled).toBe(true);
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ closeOnEscape: false, withCloseButton: false })
    );

    await act(async () => done());
    expect(button('Save').dataset.loading).toBeUndefined();
    expect(button('Cancel').disabled).toBe(false);
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ closeOnEscape: true, withCloseButton: true })
    );
    update.mockRestore();
  });
  it("has no field for where it's saved without the edition's, and saves to the private bucket", async () => {
    const { labels, onSave } = await saveWith({}, 'shared');

    expect(labels).toEqual(['Name', 'Description', 'Tags']);
    expect(onSave).toHaveBeenCalledWith(
      'Prices',
      'acme',
      'home',
      'Daily prices',
      'tabler:chart-line',
      [],
      false
    );
  });

  it("saves a dagboard in place, in its source, where the backend has sources side by side", async () => {
    const { labels, onSave } = await saveWith(
      {},
      'github.com/acme/rates',
      true
    );

    expect(labels).toEqual(['Name', 'Description', 'Tags']);
    expect(onSave).toHaveBeenCalledWith(
      'Prices',
      'acme',
      'github.com/acme/rates',
      'Daily prices',
      'tabler:chart-line',
      [],
      false
    );
  });

  it("offers the edition's field for where it's saved, starting at the dagboard's", async () => {
    const { labels, onSave } = await saveWith(
      {
        savePickers: {
          useWhere: () => ({
            label: 'Space',
            options: [
              {
                group: 'team',
                items: [{ label: 'shared', value: 'acme.shared' }],
              },
            ],
          }),
        },
      },
      'shared'
    );

    expect(labels).toEqual(['Name', 'Space', 'Description', 'Tags']);
    expect(onSave).toHaveBeenCalledWith(
      'Prices',
      'acme',
      'shared',
      'Daily prices',
      'tabler:chart-line',
      [],
      false
    );
  });

  it.each(["Regression with R's glm", 'Café'])(
    'saves it as %j',
    async (name) => {
      const { onSave } = await saveWith({}, 'shared', false, name);

      expect(onSave).toHaveBeenCalledWith(
        name,
        'acme',
        'home',
        'Daily prices',
        'tabler:chart-line',
        [],
        false
      );
    }
  );

  describe('under a name its place has a dagboard with already', () => {
    it('saves nothing, says so on the name, and replaces that dagboard only once the user chooses Replace it', async () => {
      const exists = vi.fn(async () => true);
      const { text, onSave, replace } = await saveWith(
        {},
        'shared',
        false,
        'Alpha',
        exists
      );

      expect(exists).toHaveBeenCalledWith('acme', 'home', 'Alpha');
      expect(onSave).not.toHaveBeenCalled();
      expect(text).toContain('A dagboard called Alpha exists already.');
      await act(async () => replace()!.click());
      expect(onSave).toHaveBeenCalledWith(
        'Alpha',
        'acme',
        'home',
        'Daily prices',
        'tabler:chart-line',
        [],
        true
      );
    });

    it('gives Save back the focus that the browser took from it while it asked', async () => {
      let answer!: (there: boolean) => void;
      const exists = vi.fn(
        () => new Promise<boolean>((resolve) => (answer = resolve))
      );
      const rendered = await renderWithAppearance(
        <ShellSlotsProvider slots={{}}>
          <SaveDashboardForm
            onSave={vi.fn()}
            dashboardId="Prices"
            org="acme"
            bucket="shared"
            description="Daily prices"
            icon="tabler:chart-line"
            tags={[]}
            nodesById={{}}
            name="Alpha"
            exists={exists}
          />
        </ShellSlotsProvider>,
        { defaults: DEFAULTS }
      );
      unmount = rendered.unmount;
      const save = [...rendered.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Save'
      )!;
      const blurred = blurWhenDisabled();
      focusFromKeyboard(save);
      await act(async () => save.click());
      expect(exists).toHaveBeenCalledTimes(1);
      expect(blurred()).toBe(1);
      expect(document.activeElement).toBe(document.body);

      await act(async () => answer(true));
      expect(rendered.container.textContent).toContain(
        'A dagboard called Alpha exists already.'
      );
      expect(document.activeElement).toBe(save);
    });

    it("names the place as the edition's field for it does", async () => {
      const { text, onSave } = await saveWith(
        SPACES,
        'shared',
        false,
        'Alpha',
        async () => true
      );

      expect(onSave).not.toHaveBeenCalled();
      expect(text).toContain('Team space has a dagboard called Alpha already.');
    });

    it('saves under a name of its own, which no dagboard there has, without Replace it', async () => {
      const { onSave, replace } = await saveWith(
        {},
        'shared',
        false,
        'Beta',
        async () => false
      );

      expect(replace()).toBeNull();
      expect(onSave).toHaveBeenCalledWith(
        'Beta',
        'acme',
        'home',
        'Daily prices',
        'tabler:chart-line',
        [],
        false
      );
    });

    it('asks nothing of a dagboard saved under its own name, in its own place, which it replaces as before', async () => {
      const exists = vi.fn(async () => true);
      const { onSave } = await saveWith(
        SPACES,
        'shared',
        false,
        undefined,
        exists
      );

      expect(exists).not.toHaveBeenCalled();
      expect(onSave).toHaveBeenCalledWith(
        'Prices',
        'acme',
        'shared',
        'Daily prices',
        'tabler:chart-line',
        [],
        false
      );
    });

    it('leaves it to the save, which replaces nothing either, when the check fails', async () => {
      const { onSave } = await saveWith(
        {},
        'shared',
        false,
        'Alpha',
        async () => {
          throw new Error('offline');
        }
      );

      expect(onSave).toHaveBeenCalledWith(
        'Alpha',
        'acme',
        'home',
        'Daily prices',
        'tabler:chart-line',
        [],
        false
      );
    });
  });

  it("doesn't save a name a file can't have, and says why", async () => {
    const { text, onSave } = await saveWith({}, 'shared', false, 'Prices/2025');

    expect(onSave).not.toHaveBeenCalled();
    expect(text).toContain(
      'Name can\'t contain any of these: / \\ : * ? " < > |'
    );
  });
});

describe("the save form's Tags field", () => {
  beforeEach(() => {
    // The picker scrolls its option picked into view
    Element.prototype.scrollIntoView = vi.fn();
  });

  /** Renders the form for a dagboard with `tags`, where the workspace's have `knownTags`. */
  async function renderTags(tags: string[], knownTags?: string[]) {
    const onSave = vi.fn();
    const rendered = await renderWithAppearance(
      <ShellSlotsProvider slots={{}}>
        <SaveDashboardForm
          onSave={onSave}
          dashboardId="Prices"
          org="acme"
          bucket="home"
          description=""
          icon=""
          tags={tags}
          nodesById={{}}
          knownTags={knownTags}
        />
      </ShellSlotsProvider>,
      { defaults: DEFAULTS }
    );
    unmount = rendered.unmount;
    const { container } = rendered;
    // The Tags field is the form's last text field
    const field = () => [...container.querySelectorAll('input')].at(-1)!;
    return {
      onSave,
      /** Types `text` in the Tags field, as the user does. */
      type: async (text: string) => {
        await act(async () => field().focus());
        await act(async () => {
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            'value'
          )!.set!.call(field(), text);
          field().dispatchEvent(new Event('input', { bubbles: true }));
        });
      },
      /** Picks the option `text` the field offers. */
      pick: async (text: string) =>
        act(async () =>
          [...document.querySelectorAll<HTMLElement>('[role="option"]')]
            .find((option) => option.textContent === text)!
            .click()
        ),
      options: () =>
        [...document.querySelectorAll('[role="option"]')].map(
          (option) => option.textContent
        ),
      save: async () =>
        act(async () =>
          [...container.querySelectorAll('button')]
            .find((button) => button.textContent === 'Save')!
            .click()
        ),
    };
  }

  const savedTags = (onSave: ReturnType<typeof vi.fn>) =>
    onSave.mock.calls[0]![5] as string[];

  it('creates a tag typed with spaces around it without them', async () => {
    const form = await renderTags([]);

    await form.type('finance ');
    expect(form.options()).toContain('+ Create finance');
    await form.pick('+ Create finance');
    await form.save();

    expect(savedTags(form.onSave)).toEqual(['finance']);
  });

  it('adds nothing for a tag picked already, once trimmed', async () => {
    const form = await renderTags(['finance']);

    await form.type(' finance ');
    // Offered as picked, which a click would unpick, and not offered to create again
    expect(form.options()).toEqual(['finance']);
    await form.save();

    expect(savedTags(form.onSave)).toEqual(['finance']);
  });

  it("offers the workspace's tags, which a tag typed picks with their spelling", async () => {
    const form = await renderTags([], ['finance', 'sample']);

    await form.type('fin');
    expect(form.options()).toEqual(['finance', '+ Create fin']);
    await form.type('finance ');
    expect(form.options()).toEqual(['finance']);
    await form.pick('finance');
    await form.save();

    expect(savedTags(form.onSave)).toEqual(['finance']);
  });

  it('saves the tags of a dagboard saved with spaces around them trimmed, each once', async () => {
    const form = await renderTags([' Finance', 'Finance', 'sample ']);

    await form.save();

    expect(savedTags(form.onSave)).toEqual(['Finance', 'sample']);
  });
});
