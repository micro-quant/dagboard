// The picker's groups: Other versions, Your own copy and Every other brick, each left out
// when it's empty, and which brick or version the user picks from them.
import { t } from '@microquant/model/core/i18n/locale';
import type { FunctionNode } from '@microquant/model/dashboards/types/DashboardWrapper';

import type { GitVersionOption } from '../git-versions.ts';
import {
  byMapping,
  type ReplaceOption,
  type ReplaceOptions,
} from '../replace-options.ts';

// A version of a git brick's library, by its commit
const GIT = 'git:';
// A line that says how the check of a git brick's library's versions went, which can't be picked
const STATUS = '__none__';
// Your own copy's line for a run-only brick, which can't be picked
const NO_COPY = '__no-copy__';

export interface PickerItem {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface PickerGroup {
  group: string;
  items: PickerItem[];
}

/** What the user picks: a version of a git brick's library, or another brick. */
export type PickerChoice =
  | { kind: 'version'; version: GitVersionOption }
  | { kind: 'brick'; node: FunctionNode };

const gitVersionValue = (commit: string) => `${GIT}${commit}`;

const brickItem = (option: ReplaceOption): PickerItem => ({
  value: option.id,
  label: t('{brick} · {mapped} of {slots, plural, one {# slot maps} other {# slots map}}', { brick: option.label, mapped: option.mapped, slots: option.slots }),
});

/** A git brick's Other versions: its library's versions, then what their check says, if anything. */
export function gitVersionItems(
  versions: GitVersionOption[],
  status: string[]
): PickerItem[] {
  return [
    ...versions.map((option) => ({
      value: gitVersionValue(option.commit),
      label: option.label,
    })),
    ...status.map((label) => ({ value: STATUS, label, disabled: true })),
  ];
}

/**
 * The picker's groups for `options`. A git brick's Other versions are `gitVersions`, its
 * library's, in place of its other environments.
 */
export function pickerGroups(
  options: ReplaceOptions,
  sideBySide: boolean,
  gitVersions: PickerItem[] | undefined
): PickerGroup[] {
  // Where the backend has sources side by side, the app copies no brick between them, so
  // there's no "Your own copy": a brick of the same path in the dagboard's source is another brick
  const own = sideBySide ? [] : options.own;
  const others = sideBySide
    ? [...options.own, ...options.others].sort(byMapping)
    : options.others;
  return [
    {
      group: t('Other versions'),
      items: gitVersions ?? options.versions.map(brickItem),
    },
    {
      group: t('Your own copy'),
      items: [
        ...own.map(brickItem),
        ...(options.noCopy === undefined
          ? []
          : [{ value: NO_COPY, label: options.noCopy, disabled: true }]),
      ],
    },
    { group: t('Every other brick'), items: others.map(brickItem) },
  ].filter(({ items }) => items.length > 0);
}

/** The version or brick the picker's item `id` stands for, if it stands for one. */
export function pickerChoice(
  id: string | null,
  options: ReplaceOptions | undefined,
  gitVersions: GitVersionOption[]
): PickerChoice | undefined {
  const version = gitVersions.find(({ commit }) => id === gitVersionValue(commit));
  if (version) return { kind: 'version', version };
  const byId = new Map(
    options
      ? [...options.versions, ...options.own, ...options.others].map(
          (option) => [option.id, option]
        )
      : []
  );
  const option = id === null ? undefined : byId.get(id);
  return option && { kind: 'brick', node: option.node };
}
