import { useEffect, useState } from 'react';
import { t } from '@microquant/model/core/i18n/locale';
import { Center, Stack, Text, Title } from '@mantine/core';
import CustomButton from '@microquant/ui-kit/core/custom/CustomButton.tsx';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { rejectionMessage } from '../../core/backend/errors.ts';
import { useBusyFocus } from '../../core/hooks/useBusyFocus.ts';
import { useDagboardName } from './NoDagboardFound.tsx';

/**
 * A dagboard whose read failed for a reason other than its not being there, such as the network
 * being down or the backend failing: it names the dagboard and the reason, and offers to read it
 * again. A dagboard the backend says isn't there shows NoDagboardFound instead.
 */
export const DagboardLoadFailed = ({
  org,
  bucket,
  dashboardId,
  error,
  retrying = false,
  onRetry,
  containerHeight = '100%',
}: {
  org?: string;
  bucket?: string;
  dashboardId?: string;
  error: unknown;
  retrying?: boolean;
  onRetry: () => void;
  containerHeight?: string;
}) => {
  // ** global state ** //
  const named = useDagboardName(org, bucket, dashboardId);
  // Try again is disabled while it reads, which takes its focus: it gets it back once it's done
  const tryAgain = useBusyFocus(retrying);

  // ** local state ** //
  // The backend's message for the failure, which a rejection's body may hold, read once it's there
  const [reason, setReason] = useState<string>();
  useEffect(() => {
    let current = true;
    setReason(undefined);
    void rejectionMessage(error).then((message) => {
      if (current) {
        setReason(message);
      }
    });
    return () => {
      current = false;
    };
  }, [error]);

  return (
    <Center h={containerHeight}>
      <Stack align="center" maw={480} p="md">
        <CustomIconWrapper
          icon="tabler:cloud-off"
          size="xxxl"
          color="var(--mantine-color-red-6)"
          aria-hidden
        />
        <Title order={2} ta="center">
          {t("Couldn't open {name}", { name: named })}
        </Title>
        {reason && (
          <Text c="dimmed" size="sm" ta="center">
            {reason}
          </Text>
        )}
        <CustomButton
          ref={tryAgain}
          onClick={onRetry}
          loading={retrying}
          leftSection={<CustomIconWrapper icon="tabler:refresh" />}
        >
          {t('Try again')}
        </CustomButton>
      </Stack>
    </Center>
  );
};
