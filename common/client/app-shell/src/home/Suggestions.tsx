// The welcome's suggestions, over its prompt while the prompt is empty: each typed out a
// character at a time with a blinking caret, held with ↵ after it, then faded out, and the next typed
// in. ↵, or Tab, uses the one shown; it shows only once the suggestion is typed whole, so
// nothing moves along with the text. While the prompt has the focus, the suggestion shows whole and
// still, and while ↵ has the pointer or the focus, it stays. With reduced motion, suggestions show whole and change every few seconds. The typed text
// is a visual layer, hidden from assistive technology: the prompt's placeholder is the whole
// suggestion, and the button's name says which one it uses. The layer is as tall as the tallest
// suggestion, so the page doesn't move as they change.
import { t } from '@microquant/model/core/i18n/locale';
import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Box, Tooltip, UnstyledButton } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { useReducedMotion } from '@mantine/hooks';
import './suggestions.css';

/** How long, in ms, a character takes to type, a typed suggestion holds, its fade out takes, and the pause before the next. */
export const TYPING = { type: 35, hold: 2500, fade: 200, pause: 400 } as const;

/** With reduced motion, how long each suggestion shows, in ms. */
export const STILL_FOR = 4000;

interface SuggestionsProps {
  /** The prompt's text area, under the layer. */
  children: ReactNode;
  /** The suggestion to show, none while the prompt has text. */
  suggestion?: string;
  /** Every suggestion, whose tallest sets the layer's height. */
  all: readonly string[];
  /** Whole and still, while the prompt has the focus. */
  still: boolean;
  /** Once the suggestion has shown, for the next. */
  onDone: () => void;
  /** ↵, which uses the suggestion shown. */
  onUse: () => void;
  /** The text area's font size, line height and padding, which the layer matches. */
  textStyle: CSSProperties;
}

export function Suggestions({ children, suggestion, all, still, onDone, onUse, textStyle }: SuggestionsProps) {
  const reduced = useReducedMotion() === true;
  const layer: CSSProperties = {
    ...textStyle,
    gridArea: '1 / 1',
    display: 'grid',
    // Over the text area, whose Mantine wrapper is positioned, so a click reaches ↵ rather than
    // focusing the prompt under it; everywhere else, clicks go through to the text area
    position: 'relative',
    zIndex: 1,
    pointerEvents: 'none',
    fontFamily: 'var(--mantine-font-family)',
    color: 'var(--mantine-color-placeholder)',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
  };
  return (
    <Box style={{ display: 'grid' }}>
      <Box style={{ gridArea: '1 / 1', minWidth: 0 }}>{children}</Box>
      {suggestion !== undefined && (
        <Box style={layer} data-testid="prompt-suggestion">
          {all.map((it) => (
            <Box key={it} style={{ gridArea: '1 / 1', visibility: 'hidden' }} aria-hidden>
              {it} <UseButton />
            </Box>
          ))}
          <Box style={{ gridArea: '1 / 1' }}>
            <Typed
              key={`${suggestion}|${still}|${reduced}`}
              text={suggestion}
              still={still}
              reduced={reduced}
              onDone={onDone}
              button={
                <UseButton
                  aria-label={t('Use the suggestion: {suggestion}', { suggestion })}
                  style={{ pointerEvents: 'auto' }}
                  // The prompt keeps the focus, or gets it from the click
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={onUse}
                />
              }
            />
          </Box>
        </Box>
      )}
    </Box>
  );
}

/** ↵, quiet in the placeholder's colour until hovered, which uses the suggestion. */
function UseButton(props: { 'aria-label'?: string; style?: CSSProperties; onMouseDown?: (event: MouseEvent) => void; onClick?: () => void }) {
  const button = (
    <UnstyledButton className="prompt-use" tabIndex={props.onClick === undefined ? -1 : undefined} {...props}>
      <CustomIcon icon="tabler:corner-down-left" size="sm" />
    </UnstyledButton>
  );
  return props.onClick === undefined ? button : <Tooltip label={t('Use this suggestion')}>{button}</Tooltip>;
}

/**
 * The suggestion, typed, held with `button` after it, faded out, then `onDone`; whole with `button`,
 * then `onDone`, with reduced motion; or whole and still with `button`. While `button` has the
 * pointer or the focus, the suggestion stays as it is, not faded, so it can be read and used, and
 * the focused button isn't taken away; once they leave, it holds again before it goes on.
 */
function Typed({ text, still, reduced, onDone, button }: { text: string; still: boolean; reduced: boolean; onDone: () => void; button: ReactNode }) {
  const [length, setLength] = useState(still || reduced ? text.length : 0);
  const [fading, setFading] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;
  if (held && fading) {
    setFading(false);
  }
  // The prompt's, which is new at each render
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (still || held) {
      return undefined;
    }
    const step = (): [number, () => void] => {
      if (reduced) {
        return [STILL_FOR, () => done.current()];
      }
      if (!fading) {
        return length < text.length ? [TYPING.type, () => setLength(length + 1)] : [TYPING.hold, () => setFading(true)];
      }
      return [TYPING.fade + TYPING.pause, () => done.current()];
    };
    const [delay, next] = step();
    const timer = setTimeout(next, delay);
    return () => clearTimeout(timer);
  }, [still, held, reduced, text, length, fading]);

  const whole = length === text.length;
  return (
    <span
      style={{ opacity: fading ? 0 : 1, transition: `opacity ${TYPING.fade}ms ease-out` }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <span aria-hidden data-testid="suggestion-typed">
        {text.slice(0, length)}
        {!still && !reduced && !whole && <span className="prompt-caret" />}
      </span>
      {whole && <> {button}</>}
    </span>
  );
}
