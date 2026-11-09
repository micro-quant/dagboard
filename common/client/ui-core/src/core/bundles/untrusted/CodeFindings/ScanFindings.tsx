// The static scan's findings: how many it flagged, the hosts the code names, and each flagged
// file's findings, with a badge for the rule that found each.
import { Badge, Group, Stack, Text } from '@mantine/core';
import type { CodeScan, CodeScanRule } from '@microquant/api-core';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import type { FindingsWords } from './props.ts';

const RULES: Record<CodeScanRule, { readonly label: string; color: string }> = {
  network: {
    get label() {
      return t('Network');
    },
    color: 'orange',
  },
  browser: {
    get label() {
      return t('Browser');
    },
    color: 'orange',
  },
  'dynamic-code': {
    get label() {
      return t('Dynamic code');
    },
    color: 'red',
  },
  system: {
    get label() {
      return t('System');
    },
    color: 'red',
  },
  'unlisted-import': {
    get label() {
      return t('Unlisted import');
    },
    color: 'yellow',
  },
  unreadable: {
    get label() {
      return t('Not checked');
    },
    color: 'gray',
  },
};

export function ScanFindings({
  scan,
  label,
  file: noun,
}: {
  scan: CodeScan;
  label: (path: string) => string;
  file: FindingsWords['file'];
}) {
  const flagged = scan.files.filter(({ findings }) => findings.length > 0);
  const count = flagged.reduce((sum, { findings }) => sum + findings.length, 0);
  return (
    <>
      <Text size="sm">
        {count === 0
          ? t(
              'It found nothing to flag in its {file, select, brick {Logic Bricks} other {files}}.',
              { file: noun }
            )
          : noun === 'brick'
            ? t(
                'It flagged {count, plural, one {# thing} other {# things}} in {flagged} of its {total, plural, one {# Logic Brick} other {# Logic Bricks}}.',
                { count, flagged: flagged.length, total: scan.files.length }
              )
            : t(
                'It flagged {count, plural, one {# thing} other {# things}} in {flagged} of its {total, plural, one {# file} other {# files}}.',
                { count, flagged: flagged.length, total: scan.files.length }
              )}
        {scan.hosts.length > 0 &&
          ` ${t('Their code names {count, plural, one {the host} other {the hosts}} {hosts}.', { count: scan.hosts.length, hosts: formatList(scan.hosts) })}`}
      </Text>
      {flagged.map(({ file, findings }) => (
        <Stack gap={2} key={file} data-testid="code-findings-file">
          <Text size="xs" c="dimmed" ff="monospace">
            {label(file)}
          </Text>
          {findings.map(({ rule, line, message }, i) => (
            <Group key={i} gap="xs" wrap="nowrap" align="baseline">
              <Badge
                size="xs"
                variant="light"
                color={RULES[rule].color}
                style={{ flex: '0 0 auto' }}
              >
                {RULES[rule].label}
              </Badge>
              <Text size="sm" data-testid="code-finding">
                {line !== null && `${t('Line {line}:', { line })} `}
                {message}
              </Text>
            </Group>
          ))}
        </Stack>
      ))}
    </>
  );
}
