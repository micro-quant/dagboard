import { t } from '@microquant/model/core/i18n/locale';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { AppShell, ScrollArea } from '@mantine/core';
import type { ChatMessageJson, ChatThreadJson } from '@microquant/api-core';
import { numberToTimestamp } from '@microquant/model/core/utils/date-utils';
import { ASSISTANT_ICON } from '@microquant/ui-kit/core/utils/constants.ts';

import { useBackend } from '../backend/BackendProvider.tsx';
import { usePanelConversion } from '../code-import/usePanelConversion.ts';
import { MainAsideHeader } from '../layouts/main-layout/aside/MainAsideHeader.tsx';
import { useShellSlots } from '../layouts/main-layout/ShellSlots.tsx';
import { useScope } from '../tenant/TenantProvider.tsx';
import { AskSection } from './AiAssistantAside/AskSection.tsx';
import { PastChats } from './AiAssistantAside/PastChats.tsx';
import { ScrollToBottom } from './AiAssistantAside/ScrollToBottom.tsx';
import { useAskQuestions } from './AiAssistantAside/useAskQuestions.ts';
import { useFollowLatest } from './AiAssistantAside/useFollowLatest.ts';
import { planModels } from './credits/credits.ts';
import {
  useAssistantCredits,
  useAssistantCreditsStore,
} from './credits/useAssistantCredits.ts';
import useAiChatHistory from './hooks/useAiChatHistory.ts';
import { useAssistantReady } from './hooks/useAskAssistant.ts';
import { ConversionInPanel } from './QuestionsAndAnswers/ConversionInPanel.tsx';
import { QuestionsAndAnswers } from './QuestionsAndAnswers/QuestionsAndAnswers.tsx';
import useAiChatStore from './store/useAiChatStore.ts';
import { useAssistantPageStore } from './store/useAssistantPageStore.ts';

export { aiDisclosure } from './AiAssistantAside/disclosure.ts';

export const AiAssistantAside = () => {
  // ** global state ** //
  const { assistantSetup, assistantCreditsOwner = 'org', rateCard } = useShellSlots();
  const ready = useAssistantReady();
  const {
    thread: kept,
    org: keptIn,
    threadTooLong: keptTooLong,
    pendingQuestion,
    pendingNote,
    setThread: keep,
    clearPendingQuestion,
  } = useAiChatStore();
  const scope = useScope();
  const org = scope.assistant ?? scope.org;
  // The conversation is the org's it started in: after switching org, as an edition with several
  // orgs lets the user, the panel starts a new one, so one org's conversation is neither shown in
  // another nor sent to its AI engine with its questions
  const ours = keptIn === undefined || keptIn === org;
  const thread = ours ? kept : undefined;
  const threadTooLong = ours && keptTooLong;
  const setThread = useCallback(
    (next: ChatThreadJson | undefined) => keep(next, org),
    [keep, org]
  );
  const { data: threadHistory } = useAiChatHistory(thread?.id);
  const { codeImport, savedChats } = useBackend();
  // The managed AI credits the questions are charged to, if any
  const { data: credits, refetch: refetchCredits } = useAssistantCredits(org);
  const {
    model: picked,
    costs,
    ranOutIn,
    pick,
    setCost,
    setRanOutIn,
  } = useAssistantCreditsStore();
  // A conversion asked from elsewhere, such as the single-user prompt with a file, shows in
  // place of the conversation until the next question
  const {
    conversion,
    run: runConversion,
    clear: clearConversion,
  } = usePanelConversion();
  // The dagboard or brick open beside the panel, which questions are about
  const page = useAssistantPageStore((state) => state.page);

  // ** local state ** //
  const questionInput = useRef<HTMLInputElement>(null);

  // ** local vars ** //
  // What the assistant needs first, such as an AI linked, in place of the input until it's ready
  const needsSetup = !ready && assistantSetup !== undefined;
  // A question asked from elsewhere, such as the app's prompt's, waits for that, shown as asked
  const waiting = ready ? undefined : pendingQuestion;
  // The input waits while a conversion runs, as it can't change what isn't saved
  const takesQuestions = !needsSetup && conversion?.status !== 'converting';
  // The next question starts a new conversation
  const startsThread = thread === undefined || threadTooLong;
  // The plan's models, and the one that answers: the one picked, or else the plan's first
  const models = useMemo(
    () => (credits ? planModels(credits.plan, rateCard) : []),
    [credits?.plan, rateCard]
  );
  const model = models.find(({ id }) => id === picked) ?? models[0];
  const { submitQuestion, submittedMsg, isPending, asking, answered } = useAskQuestions({
    org,
    thread,
    startsThread,
    setThread,
    models,
    picked,
    pick,
    credits,
    refetchCredits,
    setCost,
    setRanOutIn,
    owner: assistantCreditsOwner,
    openSetup: assistantSetup?.open,
    clearConversion,
  });
  // A question of the conversation shown is being answered, or its new conversation is starting:
  // the next waits for it, so that it's asked after the answer, with it, and its answer lands
  // under it
  const answering =
    (isPending && asking?.threadId === thread?.id) ||
    (startsThread && submittedMsg !== undefined);
  // Once the assistant refused a question for the credits, and until they're read as available, or
  // as not charged, as with the user's own key, the org's admins can buy more, or set the org's own
  // engine, in place of asking
  const outOfCredits =
    ranOutIn === org && credits !== null && credits?.available !== true;
  const shownQuestion = waiting ?? (startsThread ? submittedMsg : undefined);
  const messages: ChatMessageJson[] = useMemo(() => {
    return shownQuestion !== undefined
      ? [
          {
            content: shownQuestion,
            createdAt: numberToTimestamp(new Date().getTime()),
            role: 'user',
            id: '',
          },
        ]
      : threadHistory?.messages || [];
  }, [shownQuestion, threadHistory]);

  // ** Effects ** //
  // A question asked from elsewhere, such as "Explain this dagboard" or the app's prompt, once the
  // assistant can take it. The store's question is taken as it's asked, so that it's asked once,
  // and the input is focused for the next one.
  useEffect(() => {
    const question = useAiChatStore.getState().pendingQuestion;
    if (!ready || question === undefined) return;
    clearPendingQuestion();
    submitQuestion(question);
    questionInput.current?.focus();
  }, [ready, pendingQuestion]);

  // A conversion asked from elsewhere, once the assistant can take it, in the assistant's org
  // A dear one asks first, and Convert there runs it
  const convert = (confirmed = false) => {
    if (codeImport) runConversion(codeImport, scope.assistant, confirmed);
  };
  useEffect(() => {
    if (ready && conversion?.status === 'waiting') convert();
  }, [ready, conversion?.status]);

  // Credits bought, the next period's allowance, or questions no longer charged take questions again
  const uncharged = credits === null;
  useEffect(() => {
    if ((uncharged || credits?.available) && ranOutIn === org)
      setRanOutIn(undefined);
  }, [uncharged, credits?.available, ranOutIn, org]);

  const {
    scrollAreaViewport,
    hasUserScrolledUp,
    scrollToBottom,
    handleScrollPositionChange,
  } = useFollowLatest(messages, conversion);

  return (
    <>
      <MainAsideHeader
        title={t('Assistant')}
        icon={ASSISTANT_ICON}
        actions={
          savedChats && (
            <PastChats
              savedChats={savedChats}
              threadId={thread?.id}
              onOpen={(next) => {
                clearConversion();
                setThread(next);
              }}
              disabled={answering || conversion?.status === 'converting'}
            />
          )
        }
      />
      <AppShell.Section
        component={ScrollArea}
        viewportRef={scrollAreaViewport}
        onScrollPositionChange={handleScrollPositionChange}
        grow
        scrollbars="y"
        offsetScrollbars
        styles={{
          viewport: {
            paddingTop: '12px',
            paddingLeft: '12px',
            position: 'relative',
          },
        }}
      >
        {conversion ? (
          <ConversionInPanel
            conversion={conversion}
            onRetry={() => convert()}
            onConfirm={() => convert(true)}
          >
            {needsSetup && <assistantSetup.Setup />}
          </ConversionInPanel>
        ) : (
          <QuestionsAndAnswers
            messages={messages}
            isLoading={
              waiting === undefined &&
              (isPending || (startsThread && submittedMsg !== undefined))
            }
            note={waiting === undefined ? undefined : pendingNote}
            costs={costs}
            answered={answered}
          >
            {needsSetup && <assistantSetup.Setup />}
          </QuestionsAndAnswers>
        )}
        {hasUserScrolledUp && <ScrollToBottom onClick={scrollToBottom} />}
      </AppShell.Section>
      <AskSection
        outOfCredits={outOfCredits}
        takesQuestions={takesQuestions}
        page={page}
        credits={credits}
        models={models}
        model={model}
        onPick={pick}
        onQuestionSubmit={submitQuestion}
        waits={answering}
        inputRef={questionInput}
        asksForChange={Boolean(messages.length || conversion)}
      />
    </>
  );
};
