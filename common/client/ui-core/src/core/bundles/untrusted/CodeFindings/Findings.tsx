// The panel of the code check: the static scan's findings, then the offer of the AI vendor's
// review, the review while it runs, and its answer.
import {
  Alert,
  Button,
  Group,
  Loader,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { isWidgetCode, type CodeReview } from '@microquant/api-core';
import { AI_VENDOR_NAMES } from '@microquant/contracts/assistant';
import { t } from '@microquant/model/core/i18n/locale';
import { useQuery } from '@tanstack/react-query';

import { useBackend } from '../../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../../backend/errors.ts';
import { BRICKS, FILES, type CodeFindingsProps } from './props.ts';
import { ReviewAnswer } from './ReviewAnswer.tsx';
import { ScanFindings } from './ScanFindings.tsx';
import { useReview } from './useReview.ts';

export function Findings({
  codeReview,
  name,
  description,
  files,
  modules,
  update,
  words = files.some(({ path }) => isWidgetCode(path)) ? FILES : BRICKS,
}: CodeFindingsProps & { codeReview: CodeReview }) {
  // ** global state ** //
  const { assistantKey } = useBackend();
  const sent = files.map(({ path, text }) => ({ path, text }));
  const scan = useQuery({
    queryKey: ['code-scan', sent, modules ?? []],
    queryFn: async ({ signal }) => {
      try {
        return await codeReview.scan(sent, modules, signal);
      } catch (error) {
        throw new Error(await rejectionMessage(error), { cause: error });
      }
    },
    staleTime: Infinity,
    retry: false,
  });
  // The edition's key form keeps the status under this key too
  const { data: key } = useQuery({
    queryKey: ['assistant-key'],
    queryFn: () => assistantKey!.status(),
    enabled: assistantKey !== undefined,
    staleTime: Infinity,
  });
  const vendor = key ? AI_VENDOR_NAMES[key.vendor] : t('The AI vendor');

  const { review, setReview, stop, ask } = useReview(codeReview, {
    name,
    description,
    sent,
    update,
  });

  const label = (path: string) =>
    files.find((file) => file.path === path)?.label ?? path;

  return (
    <Stack gap="xs">
      <Stack gap={4} data-testid="code-findings">
        <Title order={6}>{t('Code check')}</Title>
        {scan.isPending ? (
          <Group gap="sm">
            <Loader size="sm" />
            <Text size="sm">{t('Checking its code…')}</Text>
          </Group>
        ) : scan.isError ? (
          <Text size="sm" c="red">
            {t("Couldn't check the code: {error}", {
              error: scan.error.message,
            })}
          </Text>
        ) : (
          <ScanFindings scan={scan.data} label={label} file={words.file} />
        )}
        <Text size="xs" c="dimmed">
          {t(
            "The check reads the code without running it. A flag isn't always harmful, and it can miss what is, so a clean check doesn't make the code safe."
          )}
        </Text>
      </Stack>
      {key && !key.set && (
        <Text size="sm" c="dimmed" data-testid="code-review-offer">
          {t(
            'Link an AI key for the assistant to have {vendor} review this code too.',
            { vendor }
          )}
        </Text>
      )}
      {key?.set && scan.isSuccess && review.step === 'idle' && (
        <Stack gap={4} data-testid="code-review-offer">
          <Text size="sm">
            {t(
              "{vendor} can review this code too. Asking it sends {vendor} the code of these {file, select, brick {Logic Bricks} other {files}}, {described, select, package {its description} other {the dagboards' descriptions}}{update, select, yes {, the update's changes and commit messages} other {}} and the findings above, with your AI key.",
              { vendor, ...words, update: update ? 'yes' : 'no' }
            )}
          </Text>
          <Group>
            <Button
              size="xs"
              variant="default"
              onClick={() => void ask(scan.data)}
            >
              {t('Ask {vendor} to review it', { vendor })}
            </Button>
          </Group>
        </Stack>
      )}
      {review.step === 'reviewing' && (
        <Group gap="sm">
          <Loader size="sm" />
          <Text size="sm">
            {t('{vendor} is reviewing the code…', { vendor })}
          </Text>
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              stop();
              setReview({ step: 'idle' });
            }}
          >
            {t('Stop review')}
          </Button>
        </Group>
      )}
      {review.step === 'failed' && scan.isSuccess && (
        <Alert color="red" title={t('Review failed')}>
          <Stack gap="xs">
            <Text size="sm">{review.message}</Text>
            <Group>
              <Button
                size="xs"
                variant="default"
                onClick={() => void ask(scan.data)}
              >
                {t('Try again')}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {review.step === 'reviewed' && (
        <ReviewAnswer review={review.review} vendor={vendor} label={label} />
      )}
    </Stack>
  );
}
