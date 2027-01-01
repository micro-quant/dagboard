// @vitest-environment jsdom
// The prompt with no AI linked, in one long journey on the prompt's fixtures (prompt-fixtures.ts):
// Go opens the draft and Set up AI over it, whose Explore samples first opens the gallery, the
// site's page, in a tab of its own; the home's prompt keeps its text, the draft's panel keeps the
// question, and setting up an AI from the panel's card, in Settings → AI, asks it. It takes more
// than 5 s on a slow runner, so the slow suite runs it; prompt.test.tsx has the prompt's other tests.
import { act } from 'react';
import { click, eventually, find, openApp, typeInto as typeIntoInput } from './app.tsx';
// The dagboard's page loads with the file's imports, rather than in the first test that opens a
// dagboard, whose time would then hold the page's load too
import '@microquant/app-shell/routes/DagboardRoute.tsx';
import { navigated } from '@microquant/ui-core/core/router-testing.ts';
import { describe, expect, it, vi } from 'vitest';
import { buttonIn, KEY, linkAiDialog, NEW, prompt, QUESTION, STORED, typeInto, waitingPanel } from './prompt-fixtures.ts';

// The new dagboard's page lays out its panels, which the stand-ins show
vi.mock('react-resizable-panels', () => import('./resizable-panels.tsx'));

describe('the prompt', () => {
  it("keeps the draft and its question from Set up AI's Explore samples first, and the prompt its text, until an AI is set up", async () => {
    const { backend, router } = await openApp('/~');
    const createThread = vi.spyOn(backend.assistant, 'createThread');
    vi.spyOn(backend.assistant, 'ask').mockReturnValue(new Promise(() => {}));
    await typeInto(await prompt(), QUESTION);
    await click(await find('button[aria-label="Go"]'));

    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await click(buttonIn(await linkAiDialog(), 'Explore samples first'));
    await eventually(() => expect(open.mock.calls).toEqual([['/samples/', '_blank', 'noopener']]));
    expect(router.state.location.pathname).toBe(NEW);
    expect(sessionStorage.getItem(STORED)).toBeNull();
    expect(createThread).not.toHaveBeenCalled();
    await waitingPanel();

    // Back on the home, the prompt has its text
    await navigated(router, () => router.navigate({ to: '/' }));
    await eventually(async () => expect((await prompt()).value).toBe(QUESTION));
    // and back on the draft, the panel has its question, which setting up from the panel's card, in Settings → AI, asks
    act(() => router.history.back());
    await eventually(() => expect(router.state.location.pathname).toBe(NEW));
    const panel = await waitingPanel();
    await click([...panel.querySelectorAll('button')].find((it) => it.textContent === 'Set up AI')!);
    const part = await find('#settings-part-dagboard-to-ai');
    await typeIntoInput(part.querySelector<HTMLInputElement>('input[type="password"]')!, KEY);
    await click(buttonIn(part, 'Save'));
    await eventually(() => expect(createThread.mock.calls).toEqual([[QUESTION]]));
  });
});
