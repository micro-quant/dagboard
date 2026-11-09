import { useState } from 'react';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import type { DagboardSource } from '@microquant/api-core';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../../backend/errors.ts';
import { useScope } from '../../../tenant/TenantProvider.tsx';
import { TrustDialog, type TrustFile } from '../TrustDialog.tsx';
import {
  changedFirst,
  changedText,
  dateText,
  typeFiles,
  workspaceBricks,
} from './changed-source.ts';
import { WorkspaceFindings } from './WorkspaceFindings.tsx';

/**
 * The banner of a dagboard of the workspace whose bricks or widgets another import has changed
 * since the user trusted it, with the dialog that trusts it again, as it is now.
 */
export function ChangedSourceBanner({
  source,
  dagboard,
  description,
}: {
  source: DagboardSource;
  dagboard: DagboardJson;
  /** The dagboard's description, which an AI review compares its bricks with. */
  description?: string;
}) {
  const { bundles, functionCatalog, codeReview, widgets } = useBackend();
  const { privateBucket } = useScope();
  const queryClient = useQueryClient();
  const [reviewing, setReviewing] = useState(false);
  const [trusting, setTrusting] = useState(false);
  const [failed, setFailed] = useState<string>();
  const bricks = workspaceBricks(dagboard, source, `${privateBucket}/`);
  // Each brick's code as the workspace has it now, read each time the dialog opens
  const codes = useQueries({
    queries: bricks.map((id) => ({
      queryKey: ['trusted-brick', id],
      queryFn: () => functionCatalog.get(id),
      enabled: reviewing,
      staleTime: 0,
      gcTime: 0,
    })),
  });
  const brickFiles: TrustFile[] = bricks.map((id, i) => {
    const { data } = codes[i]!;
    return {
      path: id,
      kind: 'brick',
      id,
      ...(data ? { text: data.code ?? '' } : {}),
      ...(codes[i]!.isError || data === null
        ? { missing: t("This Logic Brick isn't in your workspace anymore.") }
        : {}),
    };
  });
  // The widgets it used as the user trusted it, and their files as installed now
  const types = Object.keys(source.widgets ?? {}).sort();
  const installed = useQuery({
    queryKey: ['trusted-widgets'],
    queryFn: () => widgets!.list(),
    enabled: reviewing && widgets !== undefined && types.length > 0,
    staleTime: 0,
    gcTime: 0,
  });
  const changedFiles = source.changedWidgetFiles ?? [];
  const widgetFiles = installed.data
    ? types
        .flatMap((type) => typeFiles(type, installed.data))
        .sort((a, b) => changedFirst(a, b, changedFiles))
    : [];
  const files = [...brickFiles, ...widgetFiles];
  const changed = [...source.changed, ...changedFiles];
  const reading =
    codes.some(({ isLoading }) => isLoading) || installed.isLoading;

  const trust = async () => {
    setTrusting(true);
    setFailed(undefined);
    try {
      await bundles!.trust(source.dagboard);
      setReviewing(false);
      // The page opens it again, unlocked, and it computes
      await queryClient.invalidateQueries({
        queryKey: ['dagboard-source', source.dagboard],
      });
    } catch (error) {
      setFailed(await rejectionMessage(error));
    } finally {
      setTrusting(false);
    }
  };

  return (
    <>
      <Alert
        color="orange"
        radius={0}
        title={t('Nothing in this dagboard runs until you trust it again')}
        data-testid="changed-source-banner"
        className="display-none-during-browser-print"
      >
        <Stack gap="xs">
          <Text size="sm">
            {t(
              '{name} came from {file}, trusted on {day}. Another import has since changed {changed}, which it uses. It shows its last results, with its inputs, Refresh and Save off, until you review the code and trust it again.',
              {
                name: source.dagboard,
                file: source.file,
                day: dateText(Date.parse(source.trusted)),
                changed: changedText(source),
              }
            )}
          </Text>
          <Group gap="sm">
            <Button size="xs" color="orange" onClick={() => setReviewing(true)}>
              {t('Review and trust…')}
            </Button>
          </Group>
        </Stack>
      </Alert>
      <TrustDialog
        opened={reviewing}
        name={source.dagboard}
        files={files}
        reading={reading}
        changed={changed}
        findings={
          codeReview && !reading ? (
            <WorkspaceFindings
              dagboard={source.dagboard}
              description={description}
              files={files}
            />
          ) : undefined
        }
        trusting={trusting}
        failed={failed}
        onTrust={() => void trust()}
        onCancel={() => {
          setFailed(undefined);
          setReviewing(false);
        }}
      />
    </>
  );
}
