import { useRef } from 'react';
import { Anchor, Button, Stack, Table, Text } from '@mantine/core';
import type { HostedRepo } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { dagboardLink } from '../share-repo.ts';
import { useDagboardIds } from './useDagboardIds.ts';
import { CopyText } from '../../common/CopyText.tsx';

/**
 * Each dagboard's link, once the URL names a repo on GitHub or GitLab: it opens the
 * dagboard in the app from the repo's default branch, for anyone who can read the repo.
 */
export function DagboardLinks({ repo }: { repo?: HostedRepo }) {
  const ids = useDagboardIds();

  if (!repo) {
    return (
      <Text size="xs" c="dimmed">
        {t(
          "Add the URL to get each dagboard's link, for anyone who can read the repo."
        )}
      </Text>
    );
  }
  if (ids.length === 0) return <Text size="sm">{t('No dagboards yet.')}</Text>;
  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed">
        {t(
          "Each link opens its dagboard from the repo's default branch, as last pushed, for anyone who can read the repo."
        )}
      </Text>
      <Table data-testid="dagboard-links">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('Dagboard')}</Table.Th>
            <Table.Th>{t('Link')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {ids.map((id) => {
            const link = dagboardLink(repo, id);
            return (
              <Table.Tr key={id}>
                <Table.Td>{id}</Table.Td>
                <Table.Td>
                  <LinkCell id={id} link={link} />
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}

/** A dagboard's link, with its Copy button, which selects the link where the copy is refused. */
function LinkCell({ id, link }: { id: string; link: string }) {
  const anchor = useRef<HTMLAnchorElement>(null);
  return (
    <CopyText value={link} select={anchor}>
      {({ copied, copy, feedback }) => (
        <Stack gap={4} align="flex-start">
          <Anchor
            ref={anchor}
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            size="xs"
            style={{ wordBreak: 'break-all' }}
          >
            {link}
          </Anchor>
          <Button
            size="xs"
            variant="default"
            fw={400}
            aria-label={t('Copy the link of {name}', { name: id })}
            onClick={copy}
          >
            {copied ? t('Copied') : t('Copy the link')}
          </Button>
          {feedback}
        </Stack>
      )}
    </CopyText>
  );
}
