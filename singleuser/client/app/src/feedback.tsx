// One question, once in this browser: from the user's third visit, "What did you build?", with a
// field for the answer. The app has no feedback channel of its own and sends nothing: Share it opens
// the config's feedback form in a new tab, by default the public repo's Discussions in its Ideas
// category, with the answer as the form's text, for the user to post or not. The visits are counted
// in localStorage, a visit being a page load at least 30 minutes after the page load before it, and
// the question shows a minute into the third, so it doesn't greet the user. Once it has shown,
// answered, closed or left, it never shows again. Where the browser stores nothing, it doesn't show,
// since it couldn't count or remember. Only the app's page starts it (main.tsx), never the AI
// client's frame.
import { Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { APP_CONFIG, type AppConfig } from './config.ts';

/** Where this browser keeps its visits: how many, and when the last page loaded, in ms. */
export const VISITS_KEY = 'microquant.visits';
/** Where this browser keeps that the question showed. */
export const FEEDBACK_KEY = 'microquant.feedbackAsked';

/** A page load this long after the one before it starts a new visit. */
export const VISIT_GAP_MS = 30 * 60 * 1000;
/** The visit from which the question shows. */
export const ASK_FROM_VISIT = 3;
/** How long into that visit it shows. */
export const ASK_AFTER_MS = 60 * 1000;
/** The answer's length at most, so the link stays one a browser opens. */
export const MAX_ANSWER = 1500;

const NOTICE = 'mq-feedback';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

interface Visits {
  count: number;
  last: number;
}

/** The visits `storage` keeps, or none yet. It throws where `storage` can't be read. */
function readVisits(storage: Store): Visits {
  const kept = storage.getItem(VISITS_KEY);
  try {
    const { count, last } = (JSON.parse(kept ?? 'null') ?? {}) as Partial<Visits>;
    if (Number.isInteger(count) && Number.isFinite(last)) return { count: count!, last: last! };
  } catch {
    // Not a count this release wrote: counted afresh
  }
  return { count: 0, last: -Infinity };
}

/**
 * Counts this page load in `storage`'s visits at `now`, and answers how many visits there were,
 * this one included, or none where the browser can't keep them.
 */
export function countVisit(storage: Store | undefined, now: number): number | undefined {
  if (storage === undefined) return undefined;
  try {
    const { count, last } = readVisits(storage);
    const visits = now - last >= VISIT_GAP_MS ? count + 1 : Math.max(count, 1);
    storage.setItem(VISITS_KEY, JSON.stringify({ count: visits, last: now }));
    return visits;
  } catch {
    return undefined;
  }
}

/**
 * Takes the question's one showing in this browser: true the first time, when `storage` keeps
 * that it showed, and false after, or when `storage` can't be read or written.
 */
export function takeAsking(storage: Store | undefined, now: number): boolean {
  try {
    if (storage === undefined || storage.getItem(FEEDBACK_KEY) !== null) return false;
    storage.setItem(FEEDBACK_KEY, new Date(now).toISOString());
    return true;
  } catch {
    return false;
  }
}

/**
 * Where the answers go: the config's form, or else the public repo's Discussions in its Ideas
 * category, or none.
 */
export function feedbackForm({ feedbackUrl, githubUrl }: Pick<AppConfig, 'feedbackUrl' | 'githubUrl'>): string | undefined {
  return feedbackUrl ?? (githubUrl === undefined ? undefined : `${githubUrl.replace(/\/$/, '')}/discussions/new?category=ideas`);
}

/** The link that opens `form` with `answer`, cut to its length at most, as its text, and a title unless the form gives one. */
export function feedbackLink(form: string, answer: string): string {
  const url = new URL(form);
  if (!url.searchParams.has('title')) url.searchParams.set('title', t('What I built with dagboard.ai'));
  url.searchParams.set('body', answer.trim().slice(0, MAX_ANSWER));
  return url.toString();
}

/** The question, its field, and Share it, which opens the form with the answer, and Not now. */
export function FeedbackForm({ form, close }: { form: string; close: () => void }) {
  const [answer, setAnswer] = useState('');
  return (
    <Stack gap={8}>
      <Textarea
        aria-label={t('What did you build?')}
        placeholder={t('A dagboard of my sales by region, for example')}
        autosize
        minRows={2}
        maxRows={6}
        maxLength={MAX_ANSWER}
        value={answer}
        onChange={(event) => setAnswer(event.currentTarget.value)}
      />
      <Text size="xs" c="dimmed">
        {t('Share it opens a new tab with your answer, for you to post or not. The app sends nothing.')}
      </Text>
      <Group gap={8} justify="flex-end">
        <Button variant="default" size="xs" onClick={close}>
          {t('Not now')}
        </Button>
        <Button
          size="xs"
          component="a"
          href={feedbackLink(form, answer)}
          target="_blank"
          rel="noopener noreferrer"
          data-disabled={answer.trim() === '' || undefined}
          onClick={(event) => {
            if (answer.trim() === '') {
              event.preventDefault();
              return;
            }
            close();
          }}
        >
          {t('Share it')}
        </Button>
      </Group>
    </Stack>
  );
}

/** Shows the question in the corner, until it's answered or closed. */
async function showQuestion(form: string): Promise<void> {
  // As ui-core loads them, lazily
  const { notifications } = await import('@mantine/notifications');
  const close = () => notifications.hide(NOTICE);
  notifications.show({
    id: NOTICE,
    title: t('What did you build?'),
    message: <FeedbackForm form={form} close={close} />,
    autoClose: false,
    withCloseButton: true,
  });
}

interface FeedbackOptions {
  config?: Pick<AppConfig, 'feedbackUrl' | 'githubUrl'>;
  /** Default: the window's localStorage, if it has one it may read. */
  storage?: Store;
  now?: () => number;
  /** Default: Mantine's notifications. */
  show?: (form: string) => void;
  /** Whether the page is in a frame, such as an AI client's, where it never asks. Default: the window's. */
  framed?: boolean;
  setTimeout?: (run: () => void, ms: number) => unknown;
}

function windowStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Counts this page load's visit, and from the third, unless it asked before, asks the question a
 * minute in. Nothing happens in a frame or without a form to send the answers to.
 */
export function startFeedback({
  config = APP_CONFIG,
  storage = windowStorage(),
  now = Date.now,
  show = (form) => void showQuestion(form),
  framed = window.self !== window.top,
  setTimeout: later = (run, ms) => window.setTimeout(run, ms),
}: FeedbackOptions = {}): void {
  const form = feedbackForm(config);
  if (framed || form === undefined) return;
  const visits = countVisit(storage, now());
  if (visits === undefined || visits < ASK_FROM_VISIT) return;
  later(() => {
    if (takeAsking(storage, now())) show(form);
  }, ASK_AFTER_MS);
}
