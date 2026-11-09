import { t } from '@microquant/model/core/i18n/locale';
import type { MouseEvent } from 'react';
import { Anchor, Group } from '@mantine/core';
import { Crumbs } from '@microquant/ui-kit/core/common/Crumbs.tsx';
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
      <Crumbs
        crumbs={[
          {
            key: 'home',
            // Cut short before the name is, to its first letters, where a chip beside them leaves
            // the breadcrumb too little room, as Building does on a phone
            flex: '0 2 auto',
            minWidth: '2.5em',
            content: (
              <Anchor
                component={Link}
                to={home}
                onClick={(e: MouseEvent) => {
                  e.preventDefault();
                  push(home);
                }}
                size="sm"
                c="dimmed"
                truncate="end"
                data-tour="dagboard-toolbar-home"
              >
                {t('Your dagboards')}
              </Anchor>
            ),
          },
          {
            key: 'name',
            // Back as it was saved once it's saved under another name
            content: <DagboardName key={name} name={name} editable={editable} />,
          },
        ]}
      />
      {saved && <DagboardStar />}
    </Group>
  );
}
