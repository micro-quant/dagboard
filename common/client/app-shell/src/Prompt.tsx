// The prompt: what the user wants to dagboard, which Go hands to the assistant. It
// comes in two sizes, large on the first visit's welcome and one line above the dagboards' list,
// with a bare + that adds a file, and an up arrow, which is Go. Enter is Go too, and Shift+Enter
// starts a new line. Go before the AI's status is read sends once it's read, unless the prompt
// changed meanwhile. Go opens a new dagboard, a draft until it's saved, with the assistant's panel
// open, and asks the assistant there, which builds and saves it. With a file, added from
// the + or dropped on the prompt, Go converts it there instead, as ui-core's conversion does, with
// the text as its prompt: the panel shows the question with its files, the conversion's steps, then
// its summary, whose Review and import opens the conversion's review. The prompt takes what the
// conversion takes, a notebook, a module, a project's zip, a workbook or a CSV file alone,
// and the data files the code reads, and says why under it when the conversion wouldn't, along with
// what the AI vendor gets. A public GitHub repo's URL, or a folder's, pasted or dropped on its own,
// becomes the code to convert in the same way, beside the files as their data.
// With no AI set up, Go opens the draft all the same, its question waiting in the panel, and Set
// up AI over it: Start building sets one up, which starts the build, and Explore
// samples first opens the edition's gallery, in a tab of its own where it's the host's page,
// while the question waits in the panel and the prompt keeps its text. Text that a hand-off gives the home (the single-user app's handoff.ts) waits for Go too:
// with no AI set up, Set up AI opens at once, over the home, on the provider it names, and
// with one linked, the prompt takes the focus. It's
// rounder, with a soft shadow when large, the bare + and Go in the primary button's colour. In an
// AI client's frame, where the client is the assistant, there's no prompt. On the
// welcome, the empty prompt types out suggestions (home/Suggestions.tsx), whose ↵, Tab
// or Enter puts the one shown in the prompt, focused with the caret at the end, to edit or send.
import { t } from '@microquant/model/core/i18n/locale';
import { useEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type DragEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { ActionIcon, FileButton, Group, Paper, Pill, Text, Textarea, Tooltip, useMantineTheme } from '@mantine/core';
import { CODE_IMPORT_LIMITS } from '@microquant/api-core';
import type { AiVendor } from '@microquant/contracts/assistant';
import { useAskAssistant, useConvertInAssistant, useHasAssistant } from '@microquant/ui-core/core/ai-assistant/hooks/useAskAssistant.ts';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import {
  convertibleOf, isRepoUrl, pickedOf, problemOfFiles, repoLabel, useVendorName, vendorLine,
} from '@microquant/ui-core/core/code-import/conversion.ts';
import { useShellSlotsIfAny } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';
import { isSubmitEnter } from '@microquant/ui-core/core/utils/keyboard.ts';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useNavigate } from '@tanstack/react-router';
import { create } from 'zustand';
import { Suggestions } from './home/Suggestions.tsx';
import { openLinkAiDialog, useAiLinked } from './link-ai.tsx';
import { useOpenBeside } from './page-links.ts';

/**
 * What the prompt holds, its text, its files and a repo's URL, kept while the user goes elsewhere
 * first, such as to the samples, and whether the dagboard.ai site handed it off, with the provider
 * picked there, until the prompt shows it.
 */
export const usePromptText = create<{
  text: string;
  setText: (text: string) => void;
  files: File[];
  setFiles: (files: File[]) => void;
  /** A public GitHub repo's URL, or a folder's, to convert; empty for none. */
  repo: string;
  setRepo: (repo: string) => void;
  handedOff?: { vendor?: AiVendor };
}>((set) => ({
  text: '',
  setText: (text) => set({ text }),
  files: [],
  setFiles: (files) => set({ files }),
  repo: '',
  setRepo: (repo) => set({ repo }),
}));

const question = () => t('What do you want to dagboard?');

/** What the assistant's panel says under the question while no AI is linked. */
const waiting = () => t('Ready to build this. Link an AI first, and I’ll start.');

/** Link AI's labels when the prompt opens it. */
const linkFirstLabels = () => ({ title: t('Set up AI to start building'), action: t('Start building'), dismiss: t('Explore samples first') });

/** The large prompt's shadow, soft and wide, in the ink. */
const LARGE_SHADOW = '0 1px 2px rgba(16, 33, 42, 0.04), 0 24px 60px -28px rgba(16, 33, 42, 0.28)';

/**
 * Go's build: the new dagboard, a draft until it's saved, then the assistant's panel open on the
 * question, which it asks once an AI is linked. The panel focuses its input as it asks. Make's
 * Dagboard builds the same way.
 */
export function useBuildDagboard(): (question: string) => Promise<void> {
  const askAssistant = useAskAssistant();
  const navigate = useNavigate();
  const scope = useScope();
  const { track } = useShellSlotsIfAny();
  return async (question) => {
    track?.('Prompt sent', {});
    await navigate({ to: scope.links.dashboard(undefined, scope.privateBucket, NEW_PAGE_ID) });
    askAssistant(question, waiting());
  };
}

interface PromptProps {
  /** Large on the first visit, and one line once the workspace has a dagboard. */
  size: 'large' | 'line';
  /** Typed out while the large prompt is empty, the welcome's. */
  suggestions?: readonly string[];
}

export function Prompt({ size, suggestions }: PromptProps) {
  const { text, setText, files, setFiles, repo, setRepo } = usePromptText();
  const openDraft = useBuildDagboard();
  const convertInAssistant = useConvertInAssistant();
  const { codeImport } = useBackend();
  const limits = codeImport?.limits ?? CODE_IMPORT_LIMITS;
  // Whether a repo's URL converts, as the monoserver's conversion reads repos
  const repos = codeImport?.convertRepo !== undefined;
  const vendor = useVendorName();
  const navigate = useNavigate();
  const scope = useScope();
  const linked = useAiLinked();
  const hasAssistant = useHasAssistant();
  const { track, home } = useShellSlotsIfAny();
  // Go is the primary button, in the color the appearance gives primary buttons
  const { components, primaryColor } = useMantineTheme();
  const goColor: string = components.Button?.defaultProps?.color ?? primaryColor;
  // The frame shows the focus, in place of the text area's outline, and files dragged over it
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  // A folder dropped with the files, which the prompt leaves out, by its name, until files are added again
  const [folder, setFolder] = useState<string | undefined>(undefined);
  // The suggestion shown, which stays still while the text area has the focus
  const [shown, setShown] = useState(0);
  const [fieldFocused, setFieldFocused] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const resetPick = useRef<() => void>(null);
  const large = size === 'large';
  // Why the conversion wouldn't take the files, or the repo, if it wouldn't
  const problem = problemOfFiles(files, limits, repo);
  const converts = files.length > 0 || repo !== '';
  // Something to send, which Go takes while the AI's status is read too, and sends once it is
  const sendable = (text.trim() !== '' || converts) && problem === undefined;
  const ready = sendable && linked !== undefined;
  // The suggestion shown, while the prompt is empty, which is the placeholder too
  const suggestion = large && text === '' && !converts ? suggestions?.[shown] : undefined;

  // The suggestion as the prompt's text, focused with the caret at its end
  const takeSuggestion = (it: string) => {
    flushSync(() => setText(it));
    field.current?.focus();
    field.current?.setSelectionRange(it.length, it.length);
  };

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

  const clear = () => {
    setFolder(undefined);
    setText('');
    setFiles([]);
    setRepo('');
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
    if (linked.linked) {
      field.current?.focus();
    } else {
      linkFirst(question.trim(), handedOff.vendor);
    }
    // Only the status decides when: linkFirst is new at each render
  }, [linked]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // As an editor's ghost text, and Enter as the suggestion's ↵ says, which a second Enter sends
    if ((event.key === 'Tab' || isSubmitEnter(event)) && !event.shiftKey && suggestion !== undefined) {
      event.preventDefault();
      takeSuggestion(suggestion);
      return;
    }
    // Shift+Enter is a new line, and Enter while an input method composes a word is the word's
    if (isSubmitEnter(event) && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  // Each file once, by its name: one added again takes the earlier one's place
  const addFiles = (added: File[], folders: File[] = []) => {
    setFolder(folders[0]?.name);
    const names = new Set(added.map(({ name }) => name));
    setFiles([...files.filter(({ name }) => !names.has(name)), ...added]);
  };

  // A repo's URL alone, pasted or dropped, is the repo to convert, in place of the one before
  const takeRepo = (url: string, event: { preventDefault: () => void }): boolean => {
    if (!repos || !isRepoUrl(url)) {
      return false;
    }
    event.preventDefault();
    setRepo(url.trim());
    return true;
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => takeRepo(event.clipboardData.getData('text/plain'), event);

  const onDragOver = (event: DragEvent) => {
    const { types } = event.dataTransfer;
    if (!types.includes('Files') && !(repos && types.includes('text/uri-list'))) {
      return;
    }
    event.preventDefault();
    setDragging(true);
  };

  const onDrop = (event: DragEvent) => {
    setDragging(false);
    if (event.dataTransfer.files.length === 0) {
      // A link's URL, the first of the list. Any other link goes in the text where it's dropped
      // on the text area, as text does, and nowhere else, since the browser would open it in the tab
      const url = event.dataTransfer.getData('text/uri-list').split(/\r?\n/).find((line) => line !== '' && !line.startsWith('#')) ?? '';
      if (!takeRepo(url, event) && !(event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
    // A folder comes as a file the browser can't read, which the list's entries tell apart
    const items = [...(event.dataTransfer.items ?? [])].filter(({ kind }) => kind === 'file');
    const isFolder = (index: number) => items[index]?.webkitGetAsEntry?.()?.isDirectory === true;
    const dropped = [...event.dataTransfer.files];
    addFiles(
      dropped.filter((_, index) => !isFolder(index)),
      dropped.filter((_, index) => isFolder(index))
    );
  };

  const add = (
    <FileButton
      multiple
      resetRef={resetPick}
      onChange={(picked) => {
        addFiles(picked);
        resetPick.current?.();
      }}
    >
      {(props) => (
        <Tooltip label={t('Add a notebook, code, a workbook, a CSV file or the data the code reads')}>
          <ActionIcon {...props} variant="transparent" color="gray" size={40} aria-label={t('Add a file')}>
            <CustomIconWrapper icon="tabler:plus" size="md" />
          </ActionIcon>
        </Tooltip>
      )}
    </FileButton>
  );
  const chips = converts && (
    <Pill.Group gap={6} px={large ? 6 : 4} data-testid="prompt-files">
      {repo !== '' && (
        <Pill
          size="md"
          withRemoveButton
          onRemove={() => setRepo('')}
          removeButtonProps={{ 'aria-label': t('Remove {name}', { name: repoLabel(repo) }) }}
          ff="monospace"
          data-testid="prompt-repo"
        >
          {repoLabel(repo)}
        </Pill>
      )}
      {files.map((file) => (
        <Pill
          key={file.name}
          size="md"
          withRemoveButton
          onRemove={() => setFiles(files.filter((it) => it !== file))}
          removeButtonProps={{ 'aria-label': t('Remove {name}', { name: file.name }) }}
          ff="monospace"
        >
          {file.name}
        </Pill>
      ))}
    </Pill.Group>
  );
  // Why the conversion wouldn't take the files, or that a folder dropped was left out, else what the
  // AI vendor gets of them, under the prompt, which the welcome's gap already spaces
  const lineGap = large ? 0 : 8;
  const alert = problem ?? (folder === undefined ? undefined : t('{name} is a folder: add the files in it.', { name: folder }));
  const filesLine =
    alert !== undefined ? (
      <Text size="sm" c="red" role="alert" px={4} mt={lineGap}>
        {alert}
      </Text>
    ) : (
      converts && (
        <Text size="xs" c="dimmed" px={4} mt={lineGap} data-testid="prompt-vendor">
          {vendorLine(vendor, repo === '' ? pickedOf(files, '', limits).code?.name : undefined)}
        </Text>
      )
    );
  // Grey until there's something to send
  const goButton = (
    <ActionIcon
      variant="filled"
      color={goColor}
      size={large ? 44 : 36}
      radius={large ? 12 : 10}
      aria-label={t('Go')}
      disabled={!sendable}
      onClick={send}
    >
      <CustomIconWrapper icon="tabler:arrow-up" size={large ? 'md' : 'sm'} />
    </ActionIcon>
  );
  // Mantine's own padding for a textarea of the size, here so the suggestions' layer has it too
  const textStyle: CSSProperties = { fontSize: large ? 17.5 : 15, lineHeight: 1.5, paddingInline: 6, paddingBlock: large ? 9.5 : 7 };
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
  const input =
    large && suggestions !== undefined ? (
      <Suggestions
        suggestion={suggestion}
        all={suggestions}
        still={fieldFocused}
        onDone={() => setShown((shown + 1) % suggestions.length)}
        onUse={() => suggestion !== undefined && takeSuggestion(suggestion)}
        textStyle={textStyle}
      >
        {textarea}
      </Suggestions>
    ) : (
      textarea
    );

  const frame = {
    w: '100%',
    'data-prompt': size,
    style: { border: `1px solid ${focused || dragging ? 'var(--mantine-primary-color-filled)' : 'var(--app-control-border)'}` },
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    onDragOver,
    onDragLeave: () => setDragging(false),
    onDrop,
  };

  if (!hasAssistant) {
    return null;
  }
  return (
    <>
      {large ? (
        <Paper {...frame} radius="xl" shadow={LARGE_SHADOW} pt={16} px={16} pb={12}>
          {input}
          {chips}
          <Group justify="space-between" mt={8}>
            {add}
            {goButton}
          </Group>
        </Paper>
      ) : (
        <Paper {...frame} radius={16} px={8} py={8}>
          <Group gap="xs" wrap="nowrap" align="center">
            {add}
            {input}
            {goButton}
          </Group>
          {chips}
        </Paper>
      )}
      {filesLine}
    </>
  );
}
