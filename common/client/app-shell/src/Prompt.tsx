// The prompt: what the user wants to dagboard, which Go hands to the assistant. It comes in two
// sizes, large on the first visit's welcome and one line above the dagboards' list, with a bare +
// that adds a file, and an up arrow, which is Go. Enter is Go too, and Shift+Enter starts a new
// line.
//
// Go before the AI's status is read sends once it's read, unless the prompt changed meanwhile. Go
// opens a new dagboard, a draft until it's saved, with the assistant's panel open, and asks the
// assistant there, which builds and saves it.
//
// With a file, added from the + or dropped on the prompt, Go converts it there instead, as
// ui-core's conversion does, with the text as its prompt: the panel shows the question with its
// files, the conversion's steps, then its summary, whose Review and import opens the conversion's
// review. The prompt takes what the conversion takes, a notebook, a module, a project's zip, a
// workbook or a CSV file alone, and the data files the code reads, and says why under it when the
// conversion wouldn't, along with what the AI vendor gets. A public GitHub repo's URL, or a
// folder's, pasted or dropped on its own, becomes the code to convert in the same way, beside the
// files as their data.
//
// With no AI set up, Go opens the draft all the same, its question waiting in the panel, and Set
// up AI over it: Start building sets one up, which starts the build, and Explore samples first
// opens the edition's gallery, in a tab of its own where it's the host's page, while the
// question waits in the panel and the prompt keeps its text. The + opens no picker then, since
// only the AI reads the files, and a toast says so, with Set up AI.
//
// Text that a hand-off gives the home (the single-user app's handoff.ts) waits for Go too: with no
// AI set up, Set up AI opens at once, over the home, on the provider it names, and with one
// linked, the prompt takes the focus.
//
// It's rounder, with a soft shadow when large, the bare + and Go in the primary button's colour.
// In an AI client's frame, where the client is the assistant, there's no prompt.
//
// On the welcome, the empty prompt types out suggestions (home/Suggestions.tsx), whose ↵, Tab or
// Enter puts the one shown in the prompt, focused with the caret at the end, to edit or send.
//
// Its parts are in prompt/ beside it: what it holds (store.ts), Go's build (useBuildDagboard.ts),
// Go itself with the hand-off's text (useSend.ts), the files and repo it takes (useAddFiles.ts),
// and the +, the chips, the line under it, Go and the text area's views.
import { Group, Paper } from '@mantine/core';
import { CODE_IMPORT_LIMITS } from '@microquant/api-core';
import { useHasAssistant } from '@microquant/ui-core/core/ai-assistant/hooks/useAskAssistant.ts';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { problemOfFiles, useVendorName } from '@microquant/ui-core/core/code-import/conversion.ts';
import { isSubmitEnter } from '@microquant/ui-core/core/utils/keyboard.ts';
import { useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useAiLinked } from './link-ai.tsx';
import { AddFileButton } from './prompt/AddFileButton.tsx';
import { FileChips } from './prompt/FileChips.tsx';
import { FilesLine } from './prompt/FilesLine.tsx';
import { GoButton } from './prompt/GoButton.tsx';
import { PromptField } from './prompt/PromptField.tsx';
import { usePromptText } from './prompt/store.ts';
import { useAddFiles } from './prompt/useAddFiles.ts';
import { useSend } from './prompt/useSend.ts';

export { usePromptText } from './prompt/store.ts';
export { useBuildDagboard } from './prompt/useBuildDagboard.ts';

/** The large prompt's shadow, soft and wide, in the ink. */
const LARGE_SHADOW = '0 1px 2px rgba(16, 33, 42, 0.04), 0 24px 60px -28px rgba(16, 33, 42, 0.28)';

interface PromptProps {
  /** Large on the first visit, and one line once the workspace has a dagboard. */
  size: 'large' | 'line';
  /** Typed out while the large prompt is empty, the welcome's. */
  suggestions?: readonly string[];
}

export function Prompt({ size, suggestions }: PromptProps) {
  const { text, setText, files, setFiles, repo, setRepo } = usePromptText();
  const { codeImport } = useBackend();
  const limits = codeImport?.limits ?? CODE_IMPORT_LIMITS;
  // Whether a repo's URL converts, as the monoserver's conversion reads repos
  const repos = codeImport?.convertRepo !== undefined;
  const vendor = useVendorName();
  const linked = useAiLinked();
  const hasAssistant = useHasAssistant();
  // The frame shows the focus, in place of the text area's outline, and files dragged over it
  const [focused, setFocused] = useState(false);
  const { dragging, folder, setFolder, addFiles, onPaste, onDragOver, onDragLeave, onDrop } = useAddFiles({ files, setFiles, setRepo, repos });
  // The suggestion shown, which stays still while the text area has the focus
  const [shown, setShown] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const large = size === 'large';
  // Why the conversion wouldn't take the files, or the repo, if it wouldn't
  const problem = problemOfFiles(files, limits, repo);
  const converts = files.length > 0 || repo !== '';
  // Something to send, which Go takes while the AI's status is read too, and sends once it is
  const sendable = (text.trim() !== '' || converts) && problem === undefined;
  // The suggestion shown, while the prompt is empty, which is the placeholder too
  const suggestion = large && text === '' && !converts ? suggestions?.[shown] : undefined;

  // The suggestion as the prompt's text, focused with the caret at its end
  const takeSuggestion = (it: string) => {
    flushSync(() => setText(it));
    field.current?.focus();
    field.current?.setSelectionRange(it.length, it.length);
  };

  const clear = () => {
    setFolder(undefined);
    setText('');
    setFiles([]);
    setRepo('');
  };

  const send = useSend({ text, setText, files, repo, limits, linked, sendable, converts, field, clear });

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

  // The + adds files once an AI is set up, or while that's not known yet, since only the AI reads them
  const add = <AddFileButton onAdd={addFiles} aiSetUp={linked?.linked !== false} />;
  const chips = <FileChips files={files} setFiles={setFiles} repo={repo} setRepo={setRepo} large={large} field={field} />;
  const goButton = <GoButton large={large} disabled={!sendable} onClick={send} />;
  const input = (
    <PromptField
      field={field}
      large={large}
      text={text}
      setText={setText}
      suggestions={suggestions}
      shown={shown}
      setShown={setShown}
      suggestion={suggestion}
      onUse={() => suggestion !== undefined && takeSuggestion(suggestion)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
    />
  );

  const frame = {
    w: '100%',
    'data-prompt': size,
    style: { border: `1px solid ${focused || dragging ? 'var(--mantine-primary-color-filled)' : 'var(--app-control-border)'}` },
    onFocus: () => setFocused(true),
    onBlur: () => setFocused(false),
    onDragOver,
    onDragLeave,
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
      <FilesLine problem={problem} folder={folder} files={files} repo={repo} limits={limits} vendor={vendor} large={large} />
    </>
  );
}
