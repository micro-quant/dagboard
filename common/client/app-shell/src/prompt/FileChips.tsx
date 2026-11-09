import { Pill } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { repoLabel } from '@microquant/ui-core/core/code-import/conversion.ts';
import { useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';

interface FileChipsProps {
  files: File[];
  setFiles: (files: File[]) => void;
  /** A repo's URL to convert; empty for none. */
  repo: string;
  setRepo: (repo: string) => void;
  large: boolean;
  /** The prompt's text area, which takes the focus once the last chip goes. */
  field: RefObject<HTMLTextAreaElement | null>;
}

/**
 * The repo's and the files' chips, each with its remove button, while there are any. A chip's
 * button goes with it, so the focus on it moves to the next chip's, else the one before, else the
 * text area once no chip is left, rather than falling to the page, where a screen reader loses its
 * place.
 */
export function FileChips({ files, setFiles, repo, setRepo, large, field }: FileChipsProps) {
  const group = useRef<HTMLDivElement>(null);
  if (files.length === 0 && repo === '') {
    return null;
  }
  // The chips' remove buttons, their only buttons
  const buttons = () => [...(group.current?.querySelectorAll<HTMLElement>('button') ?? [])];
  const removing = (remove: () => void) => () => {
    const at = buttons().indexOf(document.activeElement as HTMLElement);
    flushSync(remove);
    if (at !== -1) {
      const left = buttons();
      (left[Math.min(at, left.length - 1)] ?? field.current)?.focus();
    }
  };
  return (
    <Pill.Group ref={group} gap={6} px={large ? 6 : 4} data-testid="prompt-files">
      {repo !== '' && (
        <Pill
          size="md"
          withRemoveButton
          onRemove={removing(() => setRepo(''))}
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
          onRemove={removing(() => setFiles(files.filter((it) => it !== file)))}
          removeButtonProps={{ 'aria-label': t('Remove {name}', { name: file.name }) }}
          ff="monospace"
        >
          {file.name}
        </Pill>
      ))}
    </Pill.Group>
  );
}
