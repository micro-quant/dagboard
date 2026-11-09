import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Box,
  getThemeColor,
  Group,
  Stack,
  Text,
  useMantineTheme,
  VisuallyHidden,
} from '@mantine/core';
import type { ChatMessageJson } from '@microquant/api-core';

import { creditsText } from '../credits/credits.ts';
import { pageOf } from '../store/useAssistantPageStore.ts';
import { AssistantOperations } from './AssistantOperations.tsx';
import { AssistantResponse } from './AssistantResponse.tsx';
import classes from './QuestionsAndAnswers.module.css';

interface QuestionsAndAnswersProps {
  messages: ChatMessageJson[];
  isLoading: boolean;
  /** A line from the assistant after the messages, such as why a question waits. */
  note?: string;
  /** What answers cost in managed AI credits, by their ids, shown under them. */
  costs?: Record<string, number>;
  /** The id of the answer that just came to a question asked here, which the status says. */
  answered?: string;
  /** What comes last, such as what the assistant needs first. */
  children?: ReactNode;
}

// The elements that start a new line in an answer, such as its paragraphs, list items, code
// blocks and table cells
const BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, tr, th, td, div, br, hr';

/**
 * An answer's text as a screen reader should hear it: its text with a space between its
 * blocks, which the element's own text runs together, as in "Prices:AAPLMSFT" for a paragraph and
 * a list.
 */
function spokenText(element: HTMLElement): string {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const block of copy.querySelectorAll(BLOCKS)) block.after(' ');
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * The conversation, from the top: each question in a
 * bubble of the primary button's colour, the ink in the single-user app, under the page it was asked
 * beside, and each answer as what it made, one checked step each, then its text in a light
 * bubble.
 * Its polite status region, there from the start, tells screen readers what the focus, which
 * stays in the input, doesn't: "Working on it…" while a question waits, then the answer that came,
 * as it reads on the page. The answers of a conversation opened from the history aren't said.
 */
export const QuestionsAndAnswers = ({
  messages,
  isLoading,
  note,
  costs = {},
  answered,
  children,
}: QuestionsAndAnswersProps) => {
  // ** global state ** //
  const theme = useMantineTheme();

  // ** local state ** //
  const [said, setSaid] = useState('');
  const answer = useRef<HTMLDivElement>(null);
  // The answer said last, so that coming back to its conversation doesn't say it again
  const saidAnswer = useRef<string | undefined>(undefined);

  // ** effects ** //
  // The answer's text once it shows, which may be after the question stops waiting, as the
  // conversation is read again; nothing for a question that got no answer
  useEffect(() => {
    const working = t('Working on it…');
    if (isLoading) {
      setSaid(working);
      return;
    }
    const text = answer.current ? spokenText(answer.current) : '';
    if (!text) {
      setSaid('');
    } else if (answered !== saidAnswer.current) {
      saidAnswer.current = answered;
      setSaid(text);
    } else {
      // A question that stopped waiting without an answer, as when it failed, leaves nothing to
      // say: the next question's "Working on it…" is then a change, which screen readers say
      setSaid((shown) => (shown === working ? '' : shown));
    }
  }, [isLoading, answered, messages]);

  // ** local vars ** //
  const questionColor = getThemeColor(
    theme.components.Button?.defaultProps?.color,
    theme
  );

  // ** handlers ** //
  return (
    // The scroll area's offset for its scrollbar is the rest of the right's room
    <Stack gap={14} pt={16} pb={16} pl={18} pr={6}>
      <VisuallyHidden role="status" data-testid="assistant-status">
        {said}
      </VisuallyHidden>
      {messages.map((chat, index) => {
        if (chat.role === 'user') {
          // With the page it was asked beside above it, as a caption
          const { question, page } = pageOf(chat.content ?? '');
          return (
            <Stack key={index} gap={4} align="flex-end">
              {page && (
                <Text size="xs" c="dimmed" data-testid="question-page">
                  {t('About {title}', { title: page.title })}
                </Text>
              )}
              <Text className={classes.question} bg={questionColor}>
                {question}
              </Text>
            </Stack>
          );
        }
        if (chat.role === 'assistant') {
          const cost = chat.id ? costs[chat.id] : undefined;
          return (
            <Stack
              key={index}
              gap="sm"
              ref={answered && chat.id === answered ? answer : undefined}
            >
              {!!chat.operations?.length && (
                <AssistantOperations operations={chat.operations} />
              )}
              <Box className={classes.answer}>
                <AssistantResponse chat={chat.content!} />
              </Box>
              {cost !== undefined && (
                <Text size="xs" c="dimmed" mt={-6} data-testid="answer-cost">
                  {t('This answer used {credits}', { credits: creditsText(cost) })}
                </Text>
              )}
            </Stack>
          );
        }
        return null;
      })}
      {isLoading && (
        <Group gap={10} wrap="nowrap" className={classes.working}>
          <span className={classes.dot} aria-hidden />
          {t('Working on it…')}
        </Group>
      )}
      {note !== undefined && <Text className={classes.answer}>{note}</Text>}
      {children}
    </Stack>
  );
};
