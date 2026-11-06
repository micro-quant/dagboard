import { t } from '@microquant/model/core/i18n/locale';
import type { MouseEvent } from 'react';
import { Anchor, Breadcrumbs, Group } from '@mantine/core';
import { Link } from '@tanstack/react-router';

import { DagboardStar } from '../DagboardStar.tsx';
import { DagboardName } from './DagboardName.tsx';

/**
 * The toolbar's breadcrumb, "Your dagboards / <name>", whose first part links `home`, which
 * `push` goes to, with the dagboard's star once it's `saved`. The name is `editable` while Edit
 * is on.
 */
export function DagboardCrumbs({
  home,
  push,
  name,
  editable,
  saved,
}: {
  home: string;
  push: (route: string) => void;
  name: string;
  editable: boolean;
  saved: boolean;
}) {
  return (
    <Group wrap="nowrap" gap={4} miw={0}>
      <Breadcrumbs
        separator="/"
        separatorMargin={6}
        miw={0}
        style={{ flexWrap: 'nowrap' }}
      >
        <Anchor
          component={Link}
          to={home}
          onClick={(e: MouseEvent) => {
            e.preventDefault();
            push(home);
          }}
          size="sm"
          c="dimmed"
          // Cut short before the name is, to its first letters, where a chip beside them leaves
          // the breadcrumb too little room, as Building does on a phone
          truncate="end"
          miw="2.5em"
          flex="0 2 auto"
          data-tour="dagboard-toolbar-home"
        >
          {t('Your dagboards')}
        </Anchor>
        {/* Back as it was saved once it's saved under another name */}
        <DagboardName key={name} name={name} editable={editable} />
      </Breadcrumbs>
      {saved && <DagboardStar />}
    </Group>
  );
}
