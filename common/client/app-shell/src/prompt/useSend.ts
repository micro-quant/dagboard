import type { CodeImportLimits } from '@microquant/api-core';
import type { AiVendor } from '@microquant/contracts/assistant';
import { useConvertInAssistant } from '@microquant/ui-core/core/ai-assistant/hooks/useAskAssistant.ts';
import { convertibleOf, pickedOf } from '@microquant/ui-core/core/code-import/conversion.ts';
import { useShellSlotsIfAny } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, type RefObject } from 'react';
import type { AiLinked } from '../link-ai/ai-linked.ts';
import { openLinkAiDialog } from '../link-ai.tsx';
import { useOpenBeside } from '../page-links.ts';
import { linkFirstLabels, waiting } from './labels.ts';
import { usePromptText } from './store.ts';
import { useBuildDagboard } from './useBuildDagboard.ts';

interface SendOptions {
  text: string;
  setText: (text: string) => void;
  files: File[];
  /** A repo's URL to convert, with the files as its data; empty for none. */
  repo: string;
  limits: CodeImportLimits;
  /** Whether an AI is linked, undefined until its status is read. */
  linked: AiLinked | undefined;
  /** Whether there's something to send that the conversion would take. */
  sendable: boolean;
  /** Whether Go converts files or a repo, rather than asks the text alone. */
  converts: boolean;
  /** The prompt's text area, which a hand-off's text focuses, once an AI is linked unless it's a draft. */
  field: RefObject<HTMLTextAreaElement | null>;
  /** Empties the prompt, its text, its files and its repo, once a conversion's AI is linked. */
  clear: () => void;
}

/**
 * Go, which opens the draft and asks the assistant there, or converts the files or the repo there,
 * with Link AI over it while no AI is linked. A Go before the AI's status is read sends once it's
 * read, unless the prompt changed meanwhile, and text that a hand-off gives the home waits for the
 * status too. Returns Go, as the button and Enter send.
 */
export function useSend({ text, setText, files, repo, limits, linked, sendable, converts, field, clear }: SendOptions): () => void {
  const openDraft = useBuildDagboard();
  const convertInAssistant = useConvertInAssistant();
  const navigate = useNavigate();
  const scope = useScope();
  const { track, home } = useShellSlotsIfAny();
  const ready = sendable && linked !== undefined;

  const start = (question: string) => {
    setText('');
    void openDraft(question);
  };

  // The new dagboard, then the assistant's panel open on the conversion of the files, or of the
  // repo with the files as its data, with the text as its prompt, which it runs once an AI is linked
  const openConversion = async (question: string) => {
    const convertible = convertibleOf(repo !== '' ? { code: null, repo, data: files, prompt: question } : pickedOf(files, question, limits));
    if (convertible === undefined) {
      return;
    }
    track?.('Prompt sent', {});
    await navigate({ to: scope.links.dashboard(undefined, scope.privateBucket, NEW_PAGE_ID) });
    convertInAssistant(convertible, waiting());
  };

  const openBeside = useOpenBeside();
  const exploreSamples = () => openBeside(home?.samples?.gallery ?? { to: '/samples' });

  // The hand-off's: Link AI over the home, whose Start building opens the draft
  const linkFirst = (question: string, vendor?: AiVendor) =>
    openLinkAiDialog({ ...linkFirstLabels(), vendor, onLinked: () => start(question), onDismiss: exploreSamples });

  const go = () => {
    const question = text.trim();
    // Until the AI's status is read, Go waits
    if (!ready || linked === undefined) {
      return;
    }
    if (converts) {
      // As with the text alone: Link AI over the draft, and the prompt starts empty once linked
      void openConversion(question).then(() => {
        if (linked.linked) {
          clear();
        } else {
          openLinkAiDialog({ ...linkFirstLabels(), onLinked: clear, onDismiss: exploreSamples });
        }
      });
      return;
    }
    if (linked.linked) {
      start(question);
      return;
    }
    // The draft first, then Link AI over it. Linking starts the build, as the panel asks the
    // question once an AI is linked, and the prompt starts empty next time.
    void openDraft(question).then(() => openLinkAiDialog({ ...linkFirstLabels(), onLinked: () => setText(''), onDismiss: exploreSamples }));
  };

  // A Go or an Enter before the AI's status is read, as on a first visit, whose home shows before
  // the monoserver's worker has read it, sends once it's read, unless the prompt changed meanwhile
  const sendOnStatus = useRef(false);
  useEffect(() => {
    sendOnStatus.current = false;
  }, [text, files, repo]);
  useEffect(() => {
    if (linked !== undefined && sendOnStatus.current) {
      sendOnStatus.current = false;
      go();
    }
    // Only the status decides when: go is new at each render
  }, [linked]);

  const send = () => {
    sendOnStatus.current = sendable && linked === undefined;
    go();
  };

  // Text from a hand-off, once the AI's status is read. The store's, rather than this render's, so
  // StrictMode's second run finds it taken
  useEffect(() => {
    const { text: question, handedOff } = usePromptText.getState();
    if (handedOff === undefined || linked === undefined) {
      return;
    }
    usePromptText.setState({ handedOff: undefined });
    if (linked.linked || handedOff.draft) {
      field.current?.focus();
    } else {
      linkFirst(question.trim(), handedOff.vendor);
    }
    // Only the status decides when: linkFirst is new at each render
  }, [linked]);

  return send;
}
