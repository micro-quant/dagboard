// A dagboard or a brick of a source the app may not write to, such as a git repo, or a
// folder the user added read-only, which opens read-only with this banner over it. A brick's
// "Copy code" copies its code for the user to paste elsewhere by hand, since the app never
// copies a brick between sources: a copy can't carry what its code imports. A dagboard's
// "Save a copy to…" copies it into a source the app may write to, the workspace first, with the
// data files it and its bricks name, pinning a git source's bricks it uses to the commit the source
// is at; the backend refuses a plain-file source's dagboard that uses its own bricks. A dry run
// shows what the copy carries first, and a copy out of a source whose code came from outside the
// app is the user trusting it. The copy then opens. Use is that copy into the workspace,
// as Settings' Sources offers it too. A copy into the workspace runs the workspace's version of
// each git library it uses, where it passes the check there; where it doesn't, the dialog asks the
// user to update the workspace to the dagboard's version or leave the dagboard in its source
// (VersionChoice.tsx).
//
// The banner is here; the dialog that saves a copy is in save-copy/, and re-exported here: the
// dialog in SaveCopyDialog.tsx, its state and the copy in useSaveCopy.ts, and what the copy
// carries in CopyPlan.tsx.
import { useState } from 'react';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import useOverlayStore from '../hooks/useOverlayStore.ts';
import { CopyText } from '../common/CopyText.tsx';
import { SaveCopyDialog } from './save-copy/SaveCopyDialog.tsx';

export { SaveCopyDialog };

/** Why the app may not write to a source, as the banner's message selects it. */
function whyReadOnly(source: Source): string {
  return source.default === true
    ? 'default'
    : source.kind === 'git'
    ? 'repo'
    : source.kind === 'cloud' && source.untrusted
      ? 'shared'
      : source.access === 'read-only'
        ? 'added'
        : 'other';
}

/** What the banner is over: a dagboard, by its id, or a brick, by its name and its code. */
type SourceCopied =
  | { kind: 'dagboard'; id: string }
  | { kind: 'brick'; name: string; code: string };

export function ReadOnlySourceBanner({
  source,
  org,
  copied,
}: {
  source: Source;
  org: string;
  copied: SourceCopied;
}) {
  const [copying, setCopying] = useState(false);
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const name = copied.kind === 'brick' ? copied.name : copied.id;
  return (
    <>
      <Alert
        color="gray"
        radius={0}
        title={t('{source} is read-only', { source: source.title })}
        data-testid="read-only-source-banner"
        className="display-none-during-browser-print"
      >
        <Stack gap="xs">
          <Text size="sm">
            {t(
              "{name} is in {source}, and {why, select, default {the app's default sources are never written to} repo {repos are never written to} shared {it may be someone else's folder, read as you reviewed it and never written to} added {you added it read-only} other {it can no longer be written to}}, so it opens read-only.",
              { name, source: source.title, why: whyReadOnly(source) }
            )}{' '}
            {copied.kind === 'brick'
              ? t(
                  "Logic Bricks can't be copied to another source, since a copy can't bring what its code imports. Copy its code, with what it imports, to use it elsewhere."
                )
              : t('Save a copy to change it.')}
          </Text>
          <Group gap="sm">
            {copied.kind === 'brick' ? (
              <CopyText value={copied.code}>
                {({ copied: done, copy, feedback }) => (
                  <>
                    <Button
                      size="xs"
                      variant="default"
                      onClick={copy}
                      data-testid="copy-brick-code"
                    >
                      {done ? t('Copied') : t('Copy code')}
                    </Button>
                    {feedback}
                  </>
                )}
              </CopyText>
            ) : (
              <>
                <Button
                  size="xs"
                  onClick={() =>
                    setActiveOverlay({
                      type: 'useSourceDagboard',
                      namespace: source.namespace,
                      id: copied.id,
                    })
                  }
                  data-testid="use-source-dagboard"
                >
                  {t('Use')}
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => setCopying(true)}
                  data-testid="save-copy-to"
                >
                  {t('Save a copy to…')}
                </Button>
              </>
            )}
          </Group>
        </Stack>
      </Alert>
      {copying && copied.kind === 'dagboard' && (
        <SaveCopyDialog
          source={source}
          org={org}
          id={copied.id}
          onClose={() => setCopying(false)}
        />
      )}
    </>
  );
}
