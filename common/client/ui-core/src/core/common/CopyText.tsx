// A Copy button's behaviour: it writes the text to the clipboard, says "Copied" once for each
// press, and, when the browser refuses the clipboard or has none, says so once and selects the
// text, so the user can copy it with the keyboard. The browser refuses it without the user's
// permission, in a frame not allowed to write it, or on a page served without HTTPS.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Box, Text, Textarea } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

// How long the button says "Copied", as Mantine's own Copy button does
const COPIED_MS = 2000;

// Out of sight but read by screen readers, as Mantine's VisuallyHidden is
const HIDDEN: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

/** What a Copy button's render function gets */
export interface CopyState {
  /** Whether the last press copied the text, for two seconds after it */
  copied: boolean;
  /** Copies the text: the button's onClick */
  copy: () => void;
  /**
   * What the last press did, for the caller to place below the button: a status region that says
   * "Copied" for screen readers, or, after a refused copy, the visible message and, unless the
   * text is shown elsewhere, a read-only field holding it
   */
  feedback: ReactNode;
}

/** Writes `text` to the clipboard, and rejects where the browser has no clipboard to write. */
async function writeClipboard(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error('No clipboard');
  await navigator.clipboard.writeText(text);
}

/**
 * Gives `element` focus and selects its text: an input's or a text area's value, or any other
 * element's content, which then takes focus without joining the tab order.
 */
function focusAndSelect(element: HTMLElement) {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    element.focus();
    element.select();
    return;
  }
  if (element.tabIndex < 0 && !element.hasAttribute('tabindex')) element.tabIndex = -1;
  element.focus();
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Copies `value` when the button that `children` renders calls `copy`. `select` is where the page
 * already shows the text, such as a read-only field or a code block: a refused copy selects it
 * there; without it, a read-only field holding the text shows in `feedback` and is selected.
 */
export function CopyText({
  value,
  select,
  children,
}: {
  value: string;
  select?: RefObject<HTMLElement | null>;
  children: (state: CopyState) => ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  // Counts the presses, so the status region's text is new each time and said again
  const [presses, setPresses] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  const field = useRef<HTMLTextAreaElement>(null);
  // Whether the field or `select` is still to be selected after a refused copy renders
  const toSelect = useRef(false);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!toSelect.current) return;
    toSelect.current = false;
    const target = select?.current ?? field.current;
    if (target) focusAndSelect(target);
  }, [presses, select]);

  const copy = () => {
    window.clearTimeout(timer.current);
    writeClipboard(value).then(
      () => {
        setFailed(false);
        setCopied(true);
        setPresses((n) => n + 1);
        timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
      },
      () => {
        setCopied(false);
        setFailed(true);
        toSelect.current = true;
        setPresses((n) => n + 1);
      }
    );
  };

  const message = failed
    ? t("The browser didn't allow copying, so the text is selected for you to copy.")
    : copied
      ? t('Copied')
      : '';
  // One region, there from the start, so that what it says is announced: hidden while it says
  // "Copied", as the button shows that, and shown with a refusal
  const feedback = (
    <>
      <Text
        role="status"
        size="xs"
        c="red"
        component="div"
        data-testid="copy-status"
        style={failed ? undefined : HIDDEN}
      >
        {message && <span key={presses}>{message}</span>}
      </Text>
      {failed && !select && (
        <Box w="100%">
          <Textarea
            ref={field}
            value={value}
            readOnly
            autosize
            minRows={1}
            maxRows={10}
            aria-label={t('Text to copy')}
            data-testid="copy-fallback"
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
            onFocus={(event) => event.currentTarget.select()}
          />
        </Box>
      )}
    </>
  );

  return <>{children({ copied, copy, feedback })}</>;
}
