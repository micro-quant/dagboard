import { t } from '@microquant/model/core/i18n/locale';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Code, Stack, Text, UnstyledButton } from '@mantine/core';
import type { LogEntryJson } from '@microquant/contracts/shared/faasd';
import { CommonLoadingBar } from '@microquant/ui-kit/core/common/common-loaders/CommonLoadingBar.tsx';

/** A line of the brick page's console: what the page says, or what the brick's run printed. */
export interface ConsoleLog {
  msg: string;
  type: 'stdout' | 'stderr' | 'warn' | 'info';
  /** Where in the code an error was raised, which a click on the line goes to */
  line?: number;
  col?: number;
  /**
   * What the console's status region says for the line, for screen readers, which don't hear the
   * console itself: set on the page's own lines on a run or a save, such as that it started or
   * how it ended, and not on what the brick printed.
   */
  status?: string;
}

/** A line that the page writes about what it did, which the status region says too. */
export function pageLine(text: string, type: ConsoleLog['type']): ConsoleLog {
  return { msg: `${text}\n`, type, status: text };
}

/**
 * The most lines the console keeps. A brick that prints a line per row can print hundreds of
 * thousands, and drawing each is what freezes the page; the newest lines are what tells how a run
 * ended, so the oldest go, as a dagboard's logs keep their newest too.
 */
export const MAX_CONSOLE_LINES = 5000;

/** The console's newest lines, and how many older ones it left out. */
export interface ConsoleLines {
  lines: ConsoleLog[];
  leftOut: number;
}

/** `kept` with `added` at its end, keeping the newest MAX_CONSOLE_LINES lines. */
export function withAdded(
  kept: ConsoleLines,
  added: readonly ConsoleLog[]
): ConsoleLines {
  // concat, not a spread into a call, whose arguments an engine caps at about 100,000
  const lines = kept.lines.concat(added);
  const over = Math.max(0, lines.length - MAX_CONSOLE_LINES);
  return over === 0
    ? { lines, leftOut: kept.leftOut }
    : { lines: lines.slice(over), leftOut: kept.leftOut + over };
}

const EMPTY: ConsoleLines = { lines: [], leftOut: 0 };

/**
 * The console's lines, with `log` to add lines at its end, one by one or as arrays, and `clear` to
 * empty it. Past MAX_CONSOLE_LINES, a first line says how many earlier ones it left out.
 * `status` is what the status region says: the statuses of the lines logged since the page last
 * drew, so that a save's end and the run it starts are both said, and none once cleared.
 */
export function useConsoleLogs() {
  const [kept, setKept] = useState<ConsoleLines>(EMPTY);
  const [status, setStatus] = useState('');
  // Whether the next status starts what the region says, rather than adding to it
  const drawn = useRef(true);
  useEffect(() => {
    drawn.current = true;
  });
  const log = useCallback((...added: (ConsoleLog | readonly ConsoleLog[])[]) => {
    const lines = added.flat();
    if (lines.length > 0) setKept((old) => withAdded(old, lines));
    const said = lines.flatMap(({ status }) => (status ? [status] : [])).join(' ');
    if (said !== '') {
      const adds = !drawn.current;
      drawn.current = false;
      setStatus((old) => (adds && old !== '' ? `${old} ${said}` : said));
    }
  }, []);
  const clear = useCallback(() => {
    setKept(EMPTY);
    setStatus('');
  }, []);
  const logs = useMemo(
    () =>
      kept.leftOut === 0
        ? kept.lines
        : [
            {
              msg: `${t('{count, plural, one {# earlier line left out} other {# earlier lines left out}}', { count: kept.leftOut })}\n`,
              type: 'info' as const,
            },
            ...kept.lines,
          ],
    [kept]
  );
  return { logs, status, log, clear };
}

/** The lines a run printed, each as stdout or stderr, leaving out those without a message or a type. */
export function runLogs(entries: LogEntryJson[]): ConsoleLog[] {
  return entries.flatMap(({ message, type }) =>
    message != undefined && type != undefined
      ? [
          {
            msg: `${message}\n`,
            type: type === 'STDOUT' ? ('stdout' as const) : ('stderr' as const),
          },
        ]
      : []
  );
}

// stdout keeps the text's own color
const LOG_COLORS: Partial<Record<ConsoleLog['type'], string>> = {
  stderr: 'var(--mantine-color-error)',
  info: 'var(--mantine-color-gray-6)',
  warn: 'var(--mantine-color-orange-filled)',
};

/**
 * A line that names a place in the code, as a button that goes there, by a click or by keyboard.
 * Its title, which screen readers read as its description and a pointer shows, says which line.
 * It looks like the other lines: its text keeps the console's font, colour and wrapping, and
 * underlines on hover. A button is a box of its own, so the line's ending newline follows it, as
 * it would make an empty line inside it.
 */
function GoToLine({
  msg,
  color,
  line,
  col,
  onGoTo,
}: {
  msg: string;
  color: string | undefined;
  line: number;
  col: number | undefined;
  onGoTo: (line: number, column: number) => void;
}) {
  const text = msg.endsWith('\n') ? msg.slice(0, -1) : msg;
  return (
    <>
      <UnstyledButton
        type="button"
        fz="xs"
        ff="inherit"
        lh="inherit"
        title={t('Go to line {line}', { line })}
        onClick={() => onGoTo(line, col || 1)}
        style={{ color, whiteSpace: 'inherit' }}
        sx={{ '&:hover': { textDecoration: 'underline' } }}
      >
        {text}
      </UnstyledButton>
      {text === msg ? '' : '\n'}
    </>
  );
}

/**
 * The console's lines, under a loading bar while the brick runs. A line that names a place in the
 * code is a button that goes there.
 */
export function BrickConsole({
  logs,
  isRunning,
  onGoTo,
}: {
  logs: ConsoleLog[];
  isRunning: boolean;
  onGoTo: (line: number, column: number) => void;
}) {
  return (
    <Stack h="100%" w="100%">
      <CommonLoadingBar
        isLoading={isRunning}
        position="fixed"
        location="top"
        size="xs"
      />

      <Code block bg="transparent" style={{ overflow: 'visible' }}>
        {logs.map(({ msg, type, line, col }, i) => {
          const color = LOG_COLORS[type];
          return line != undefined ? (
            <GoToLine
              key={i}
              msg={msg}
              color={color}
              line={line}
              col={col}
              onGoTo={onGoTo}
            />
          ) : (
            <Text key={i} span fz="xs" style={{ color }}>
              {msg}
            </Text>
          );
        })}
      </Code>
    </Stack>
  );
}
