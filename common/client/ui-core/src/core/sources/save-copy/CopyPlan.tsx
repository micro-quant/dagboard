// What a copy of a source's dagboard carries, as its dry run answers: the source's bricks it uses,
// pinned to the commit the source is at rather than copied, and the data files it reads, with
// whether each is copied or is in the source chosen already.
import { List, Stack, Text } from '@mantine/core';
import type {
  CopiedFile,
  CopyDagboardResponse,
} from '@microquant/contracts/sources';
import { formatList, t } from '@microquant/model/core/i18n/locale';

/** A data file the copy reads, and what the copy does with it. */
function fileText({ path, state }: CopiedFile): string {
  return t(
    '{path} ({state, select, copy {copied} same {there already, with the same contents} other {there already, with other contents}})',
    { path, state }
  );
}

export function CopyPlan({
  planned,
  source,
}: {
  planned: CopyDagboardResponse;
  /** The title of the source the dagboard is in. */
  source: string;
}) {
  return (
    <Stack gap={4} data-testid="save-copy-plan">
      <Text size="sm">
        {planned.pinned.length === 0
          ? t("It uses none of {source}'s Logic Bricks.", { source })
          : t(
              'It uses these Logic Bricks of {source}, pinned to its current commit, without copying them:',
              { source }
            )}
      </Text>
      {planned.pinned.length > 0 && (
        <List size="sm">
          {planned.pinned.map(({ from, to: pinned }) => (
            <List.Item key={from}>
              <Text span ff="monospace" size="sm">
                {pinned}
              </Text>
            </List.Item>
          ))}
        </List>
      )}
      {planned.data.length > 0 && (
        <Text size="sm">
          {t('Data files it reads: {files}.', {
            files: formatList(planned.data.map(fileText)),
          })}
        </Text>
      )}
    </Stack>
  );
}
