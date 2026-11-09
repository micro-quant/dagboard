import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState, type Ref } from 'react';
import { ActionIcon, Group, TextInput, useMantineTheme } from '@mantine/core';
import { useMergedRef } from '@mantine/hooks';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { isSubmitEnter } from '../utils/keyboard.ts';

interface AIAssistantInputProps {
  /** Asks the question, resolving to false when it wasn't asked, which puts it back in the input. */
  onQuestionSubmit: (question: string) => Promise<boolean>;
  /** Sends nothing while true, such as while a question is being answered: what's typed stays to send after. */
  waits?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  /** What it says while empty. */
  placeholder: string;
}

/**
 * The panel's input, pinned at its foot: a rounded field
 * with a send button in the primary button's colour, the ink in the single-user app. It takes the
 * focus as it shows.
 */
export const AIAssistantInput = ({
  onQuestionSubmit,
  waits = false,
  inputRef,
  placeholder,
}: AIAssistantInputProps) => {
  // ** global state ** //
  const { components, primaryColor } = useMantineTheme();

  // ** local state ** //
  const [inputText, setInputText] = useState('');
  // The frame shows the focus, in place of the field's outline
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ref = useMergedRef(input, inputRef);

  // ** local vars ** //
  const sendColor: string =
    components.Button?.defaultProps?.color ?? primaryColor;

  // ** handlers ** //
  const handleSubmit = () => {
    if (waits || inputText.trim() === '') return;
    const question = inputText;
    setInputText('');
    // Back to try again, unless something else was typed since
    void onQuestionSubmit(question).then((asked) => {
      if (!asked) setInputText((typed) => (typed === '' ? question : typed));
    });
  };

  useEffect(() => input.current?.focus(), []);

  return (
    <Group
      gap={8}
      wrap="nowrap"
      pl={12}
      pr={6}
      py={6}
      style={{
        borderRadius: 12,
        border: `1px solid ${focused ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)'}`,
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <TextInput
        ref={ref}
        value={inputText}
        onChange={(event) => setInputText(event.currentTarget.value)}
        aria-label={t('Ask the assistant')}
        placeholder={placeholder}
        variant="unstyled"
        flex={1}
        styles={{ input: { fontSize: 14.5, outline: 'none', border: 0 } }}
        onKeyDown={(event) => {
          if (isSubmitEnter(event)) {
            handleSubmit();
          }
        }}
      />
      <ActionIcon
        size={36}
        radius={9}
        color={sendColor}
        onClick={() => {
          // Back to the input for the next question: Send turns disabled as the input empties, and
          // a disabled button drops the keyboard focus to the page
          input.current?.focus();
          handleSubmit();
        }}
        disabled={waits || inputText.trim() === ''}
        aria-label={t('Send')}
      >
        <CustomIconWrapper icon="tabler:arrow-up" size="xs" />
      </ActionIcon>
    </Group>
  );
};
