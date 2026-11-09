// @vitest-environment jsdom
// The brick page's console keeps its newest lines, however many a run prints, and says how many
// older ones it left out. Its status, for screen readers, says the page's own lines only. A line
// that names a place in the code is a button that goes there.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

import {
  BrickConsole,
  MAX_CONSOLE_LINES,
  pageLine,
  runLogs,
  useConsoleLogs,
  withAdded,
  type ConsoleLog,
} from './BrickConsole.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const printed = (count: number) =>
  runLogs(
    Array.from({ length: count }, (_, i) => ({
      message: `${i}`,
      type: 'STDOUT' as const,
    }))
  );

// The hook's state, read after each act
function consoleHook() {
  const current = {} as ReturnType<typeof useConsoleLogs>;
  function Probe() {
    Object.assign(current, useConsoleLogs());
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  return { current, unmount: () => act(() => root.unmount()) };
}

describe('withAdded', () => {
  it('keeps every line up to the most it keeps', () => {
    const kept = withAdded({ lines: [], leftOut: 0 }, printed(10));
    expect(kept.lines).toHaveLength(10);
    expect(kept.leftOut).toBe(0);
  });

  it('drops the oldest lines past the most it keeps, and counts them', () => {
    let kept = withAdded({ lines: [], leftOut: 0 }, printed(MAX_CONSOLE_LINES));
    kept = withAdded(kept, printed(3));
    expect(kept.lines).toHaveLength(MAX_CONSOLE_LINES);
    expect(kept.leftOut).toBe(3);
    expect(kept.lines[0]!.msg).toBe('3\n');
    expect(kept.lines.at(-1)!.msg).toBe('2\n');
  });
});

describe('the brick page console', () => {
  it("takes a run's 200,000 lines, keeping the newest after a line that counts the others", () => {
    const hook = consoleHook();
    const lines = printed(200_000);
    act(() => hook.current.log({ msg: 'Executing code...\n', type: 'info' }));
    act(() => hook.current.log(lines));
    act(() => hook.current.log({ msg: 'Code execution complete.\n', type: 'info' }));

    const { logs } = hook.current;
    expect(logs).toHaveLength(MAX_CONSOLE_LINES + 1);
    expect(logs[0]!.type).toBe('info');
    expect(logs[0]!.msg).toMatch(/^195,?002 earlier lines left out\n$/);
    expect(logs[1]!.msg).toBe('195001\n');
    expect(logs.at(-2)!.msg).toBe('199999\n');
    expect(logs.at(-1)!.msg).toBe('Code execution complete.\n');

    act(() => hook.current.clear());
    expect(hook.current.logs).toEqual([]);
    hook.unmount();
  });

  it('adds lines one by one as before', () => {
    const hook = consoleHook();
    const first: ConsoleLog = { msg: 'a\n', type: 'stdout' };
    const second: ConsoleLog = { msg: 'b\n', type: 'stderr' };
    act(() => hook.current.log(first, second));
    expect(hook.current.logs).toEqual([first, second]);
    hook.unmount();
  });
});

describe("the brick page console's status", () => {
  it("says the page's lines, not what the brick printed", () => {
    const hook = consoleHook();
    act(() => hook.current.log(pageLine('Executing code...', 'info')));
    expect(hook.current.status).toBe('Executing code...');
    act(() => hook.current.log(printed(3), { msg: 'Traceback\n', type: 'stderr' }));
    expect(hook.current.status).toBe('Executing code...');
    act(() => hook.current.log(pageLine('Code execution complete (5ms).', 'info')));
    expect(hook.current.status).toBe('Code execution complete (5ms).');
    expect(hook.current.logs.at(-1)!.msg).toBe('Code execution complete (5ms).\n');
    hook.unmount();
  });

  it('says every status logged before the page draws, such as a save and the run it starts', () => {
    const hook = consoleHook();
    act(() => {
      hook.current.log(pageLine('Save successful (4ms).', 'info'));
      hook.current.log(pageLine('Executing code...', 'info'));
    });
    expect(hook.current.status).toBe('Save successful (4ms). Executing code...');
    act(() => hook.current.log(pageLine('Code execution complete (5ms).', 'info')));
    expect(hook.current.status).toBe('Code execution complete (5ms).');
    hook.unmount();
  });

  it('says a status of its own where a line has one, and nothing once cleared', () => {
    const hook = consoleHook();
    act(() =>
      hook.current.log({ msg: 'Code execution complete (5ms).\n', type: 'info', status: 'Run failed: boom' })
    );
    expect(hook.current.status).toBe('Run failed: boom');
    act(() => hook.current.clear());
    expect(hook.current.status).toBe('');
    hook.unmount();
  });
});

describe("the brick page console's lines", () => {
  it('makes a line that names a place in the code a button that goes there, and keeps the text as it was', () => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const onGoTo = vi.fn();
    const logs: ConsoleLog[] = [
      { msg: 'about to fail\n', type: 'stdout' },
      {
        msg: 'Traceback (most recent call last):\n  File "/f.py", Line 4, in handle\nValueError: boom\n',
        type: 'stderr',
        line: 4,
        col: 5,
      },
      { msg: 'Code execution complete (116ms).\n', type: 'info' },
    ];
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <BrickConsole logs={logs} isRunning={false} onGoTo={onGoTo} />
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );

    const buttons = [...container.querySelectorAll('button')];
    expect(buttons).toHaveLength(1);
    const [button] = buttons as [HTMLButtonElement];
    // a native button, which Tab reaches and Enter and Space press, named by its text
    expect(button.type).toBe('button');
    expect(button.tabIndex).toBe(0);
    expect(button.textContent).toBe(logs[1]!.msg.slice(0, -1));
    expect(button.title).toBe('Go to line 4');
    act(() => button.click());
    expect(onGoTo).toHaveBeenCalledExactlyOnceWith(4, 5);
    // the console's text, as it's copied, is the lines' own
    expect(container.querySelector('pre')!.textContent).toBe(logs.map(({ msg }) => msg).join(''));
    act(() => root.unmount());
  });
});
