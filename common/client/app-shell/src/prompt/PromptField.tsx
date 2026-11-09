import { rem, Textarea } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { Suggestions } from '../home/Suggestions.tsx';
import { question } from './labels.ts';

interface PromptFieldProps {
  field: RefObject<HTMLTextAreaElement | null>;
  large: boolean;
  text: string;
  setText: (text: string) => void;
  /** Typed out while the large prompt is empty, the welcome's. */
  suggestions?: readonly string[];
  /** The index of the suggestion shown. */
  shown: number;
  /** The suggestion shown, while the prompt is empty, which is the placeholder too. */
  suggestion: string | undefined;
  /** Shows another suggestion, the next once the one shown is done. */
  setShown: (shown: number) => void;
  /** Puts the suggestion shown in the prompt. */
  onUse: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
}

/**
 * The prompt's text area, and on the welcome the suggestions typed out over it while it's empty,
 * which stay still while it has the focus.
 */
export function PromptField({ field, large, text, setText, suggestions, shown, setShown, suggestion, onUse, onKeyDown, onPaste }: PromptFieldProps) {
  const [fieldFocused, setFieldFocused] = useState(false);
  // Mantine's own padding for a textarea of the size, here so the suggestions' layer has it too
  const textStyle: CSSProperties = { fontSize: rem(large ? 17.5 : 15), lineHeight: 1.5, paddingInline: 6, paddingBlock: large ? 9.5 : 7 };
  const textarea = (
    <Textarea
      ref={field}
      aria-label={question()}
      placeholder={suggestions?.[shown] ?? t('Describe a new dagboard')}
      variant="unstyled"
      autosize
      minRows={large ? 3 : 1}
      maxRows={large ? 10 : 6}
      size={large ? 'lg' : 'md'}
      value={text}
      onChange={(event) => setText(event.currentTarget.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onFocus={() => setFieldFocused(true)}
      onBlur={() => setFieldFocused(false)}
      flex={1}
      styles={{
        input: {
          outline: 'none',
          border: 0,
          ...textStyle,
          // The suggestion's layer shows it in place of the placeholder, which says it to assistive technology
          ...(suggestion !== undefined && ({ '--input-placeholder-color': 'transparent' } as CSSProperties)),
        },
      }}
    />
  );
  return large && suggestions !== undefined ? (
    <Suggestions
      suggestion={suggestion}
      all={suggestions}
      still={fieldFocused}
      onDone={() => setShown((shown + 1) % suggestions.length)}
      onUse={onUse}
      textStyle={textStyle}
    >
      {textarea}
    </Suggestions>
  ) : (
    textarea
  );
}
