// Replace brick…'s first step: the brick to put in the function node's place, from its
// other versions, the user's own copy of it, or every other brick of its kind. A git brick's
// other versions are its library's, which it moves to after a review.
import { t } from '@microquant/model/core/i18n/locale';
import { Button, Group, Stack, Text } from '@mantine/core';
import { SearchableSelect } from '@microquant/ui-kit/core/custom/SearchableSelect.tsx';
import { gitReference } from '@microquant/contracts/sources';
import type { FunctionNode } from '@microquant/model/dashboards/types/DashboardWrapper';
import type { Wiring } from '@microquant/model/dashboards/utils/slot-mapping';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';

import { useGitVersions } from '../../../../../core/sources/git-versions-query.ts';
import { gitVersionOptions, type GitVersionOption } from '../git-versions.ts';
import type { VersionMove } from '../GitVersionMove.tsx';
import { LibraryMoves } from '../LibraryMoves.tsx';
import { nodeTitle } from '../node-title.ts';
import { gitVersionItems, pickerChoice, pickerGroups } from './picker-groups.ts';
import { useReplaceOptions } from './useReplaceOptions.ts';
import { versionMove, versionsStatus } from '../version-move.ts';

interface BrickPickerProps {
  node: FunctionNode;
  nodeId: number;
  wiring: Wiring;
  bucket?: string;
  onPick: (next: FunctionNode) => void;
  onMove: (move: VersionMove) => void;
  onCancel: () => void;
}

export function BrickPicker({
  node,
  nodeId,
  wiring,
  bucket,
  onPick,
  onMove,
  onCancel,
}: BrickPickerProps) {
  const { options, isLoading, sideBySide } = useReplaceOptions(node, bucket);
  // A git brick's other versions are its library's
  const git = gitReference(node.functionId);
  const library = useGitVersions(git?.repo);
  const gitOptions =
    git && library.data
      ? gitVersionOptions(git.path, git.commit, library.data)
      : [];
  const moveTo = (option: GitVersionOption, nodeIds: number[]) =>
    onMove(versionMove(git!, library.data!, option, wiring, nodeIds));
  const groups = options
    ? pickerGroups(
        options,
        sideBySide,
        git && gitVersionItems(gitOptions, versionsStatus(library, git.commit))
      )
    : [];

  return (
    <Stack data-tour="replace-brick-picker">
      <Text>
        {tNodes('Replacing {brick}. It keeps its settings, and its wires and aliases where the new brick has slots for them: the next step shows each one.', {
          brick: <b>{nodeTitle(node)}</b>,
        })}
      </Text>
      {/* Above the picker, whose list opens over what's below it */}
      {git && library.data && (
        <LibraryMoves
          git={git}
          versions={library.data}
          options={gitOptions}
          wiring={wiring}
          onMove={onMove}
          moveTo={moveTo}
        />
      )}
      {!isLoading && options && groups.length === 0 ? (
        <Text c="dimmed">
          {t("There's no other brick of its kind to put in its place.")}
        </Text>
      ) : (
        <SearchableSelect
          label={t('Replace with')}
          placeholder={t('Pick a brick')}
          data-autofocus
          data={groups}
          onChange={(id) => {
            const choice = pickerChoice(id, options, gitOptions);
            if (choice?.kind === 'version') moveTo(choice.version, [nodeId]);
            else if (choice?.kind === 'brick') onPick(choice.node);
          }}
        />
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={onCancel}>
          {t('Cancel')}
        </Button>
      </Group>
    </Stack>
  );
}
