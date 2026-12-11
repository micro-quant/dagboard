// The AI calls since the app opened, in Settings → AI: their total cost and tokens, the latest
// calls with what each took and cost, and a button that downloads them all as JSON, to see where
// a costly run went or to share it. Shown only where the backend keeps the log.
import { Button, Group, Stack, Table, Text } from '@mantine/core';
import type { AiCall } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { useQuery } from '@tanstack/react-query';
import { useBackend } from '../backend/BackendProvider.tsx';
import {
  aiCallsFileName,
  aiCallsJson,
  downloadText,
  totalOf,
  type AiRunReport,
} from './ai-calls-file.ts';

/** How many of the latest calls the table shows: the file has them all. */
const SHOWN = 20;

const tokens = (n: number) => n.toLocaleString();
const dollars = (n: number | undefined) =>
  n === undefined
    ? ''
    : `$${n > 0 && n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;
const time = (at: string) =>
  new Date(at).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

/** Downloads the log, with the run that failed, if any. */
export async function downloadAiCalls(
  list: () => Promise<AiCall[]>,
  run?: AiRunReport
): Promise<void> {
  const now = new Date();
  downloadText(aiCallsJson(await list(), now, run), aiCallsFileName(now));
}

/** A button that downloads the log, with the run that failed: nothing where the backend keeps no log. */
export function DownloadAiCallsButton({ run }: { run?: AiRunReport }) {
  const { aiCalls } = useBackend();
  if (aiCalls === undefined) {
    return null;
  }
  return (
    <Button
      size="xs"
      variant="default"
      data-testid="download-ai-calls"
      onClick={() => void downloadAiCalls(() => aiCalls.list(), run)}
    >
      {t('Download the AI log')}
    </Button>
  );
}

/** The log's table of the latest calls, newest first, a failed one in red with its error as its title. */
function CallsTable({ calls }: { calls: readonly AiCall[] }) {
  return (
    <Table.ScrollContainer minWidth={560}>
      <Table fz="xs" verticalSpacing={4} striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('Time')}</Table.Th>
            <Table.Th>{t('By')}</Table.Th>
            <Table.Th>{t('Model')}</Table.Th>
            <Table.Th ta="right">{t('In')}</Table.Th>
            <Table.Th ta="right">{t('Cache read')}</Table.Th>
            <Table.Th ta="right">{t('Cache write')}</Table.Th>
            <Table.Th ta="right">{t('Out')}</Table.Th>
            <Table.Th ta="right">{t('Cost')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {calls.map((call, i) => (
            <Table.Tr
              key={`${call.at}-${i}`}
              data-testid="ai-call"
              title={call.error}
              c={call.error === undefined ? undefined : 'red'}
            >
              <Table.Td>{time(call.at)}</Table.Td>
              <Table.Td>{call.agent}</Table.Td>
              <Table.Td>{call.model}</Table.Td>
              <Table.Td ta="right">{tokens(call.tokens?.input ?? 0)}</Table.Td>
              <Table.Td ta="right">
                {tokens(call.tokens?.cacheRead ?? 0)}
              </Table.Td>
              <Table.Td ta="right">
                {tokens(call.tokens?.cacheWrite ?? 0)}
              </Table.Td>
              <Table.Td ta="right">{tokens(call.tokens?.output ?? 0)}</Table.Td>
              <Table.Td ta="right">{dollars(call.cost)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

export function AiCallsLog() {
  const { aiCalls } = useBackend();
  const { data: calls, refetch } = useQuery({
    queryKey: ['ai-calls'],
    queryFn: () => aiCalls!.list(),
    enabled: aiCalls !== undefined,
    refetchOnMount: 'always',
  });
  if (aiCalls === undefined || calls === undefined) {
    return null;
  }
  const total = totalOf(calls);
  return (
    <Stack gap="xs" mt="lg" data-testid="ai-calls">
      <Text size="sm" fw={600}>
        {t('AI calls since the app opened')}
      </Text>
      <Text size="xs" c="dimmed" data-testid="ai-calls-total">
        {calls.length === 0
          ? t('None yet.')
          : t(
              '{count} calls, about {cost}: {input} tokens in, {cached} read from the cache, {written} written to it, {output} out.',
              {
                count: String(calls.length),
                cost: dollars(total.cost),
                input: tokens(total.input),
                cached: tokens(total.cacheRead),
                written: tokens(total.cacheWrite),
                output: tokens(total.output),
              }
            )}
      </Text>
      {calls.length > 0 && (
        <CallsTable calls={calls.slice(-SHOWN).reverse()} />
      )}
      <Group gap="xs">
        <Button size="xs" variant="default" onClick={() => void refetch()}>
          {t('Refresh')}
        </Button>
        {calls.length > 0 && <DownloadAiCallsButton />}
      </Group>
    </Stack>
  );
}
