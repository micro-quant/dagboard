import { t } from '@microquant/model/core/i18n/locale';
import { useState } from 'react';
import { Text, TextInput } from '@mantine/core';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';

import { isSubmitEnter } from '../../../core/utils/keyboard.ts';
import { useSaveDashboard } from '../../edit-mode/dashboard/useSaveDashboard.tsx';
import { useDagboardContext } from '../../providers/DagboardProvider/DagboardProvider.tsx';
import { isSaveKey, nameWidth } from './name-field.ts';

/**
 * The dagboard's name in the breadcrumb, which, while Edit is on, can be changed in place:
 * Enter, or Ctrl/⌘+S, opens the dialog that saves the dagboard, with the name typed, as Save does, and Escape or
 * leaving the field puts the name back. A new dagboard's starts empty, under its placeholder.
 */
export function DagboardName({
  name,
  editable,
}: {
  name: string;
  editable: boolean;
}) {
  // ** global state ** //
  const isNew = useDagboardContext((s) => s.dashboard.id === NEW_PAGE_ID);

  // ** local state ** //
  const saved = isNew ? '' : name;
  const [typed, setTyped] = useState(saved);
  const saveAs = useSaveDashboard({ name: typed.trim() });

  if (!editable) {
    return (
      <Text size="sm" fw={500} truncate="end" title={name}>
        {name}
      </Text>
    );
  }
  return (
    <TextInput
      size="xs"
      value={typed}
      placeholder={name}
      aria-label={t('Dagboard name')}
      // As wide as the name, within the breadcrumb's room
      w={nameWidth(typed, name)}
      maw="100%"
      onChange={(event) => setTyped(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (isSubmitEnter(event)) {
          event.preventDefault();
          saveAs();
        } else if (isSaveKey(event) && typed.trim() !== '' && typed !== saved) {
          // Ctrl/⌘+S, which is Save, saves with the name typed too, as Enter does, rather than
          // the edit session's Save under the name the field would put back as it blurs
          event.preventDefault();
          event.stopPropagation();
          saveAs();
        } else if (event.key === 'Escape') {
          // Leaves the full view alone
          event.stopPropagation();
          setTyped(saved);
          event.currentTarget.blur();
        }
      }}
      onBlur={() => setTyped(saved)}
      data-tour="dagboard-toolbar-name"
    />
  );
}
