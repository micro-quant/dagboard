// The state of Save a copy and Use: the sources the dagboard may be copied into, the one chosen,
// the dry run that shows what the copy carries, read again as the choice changes, and the copy.
// A copy into the workspace runs the workspace's version of each git library it uses, where it
// passes the check there; where it doesn't, the copy waits for the user's choice of each such
// library: update the workspace to the dagboard's version, or leave the dagboard in its source.
import { useEffect, useState } from 'react';
import {
  BROWSER_NAMESPACE,
  type CopyDagboardResponse,
  type LibraryVersionChoice,
  type Source,
} from '@microquant/contracts/sources';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { rejectionMessage } from '../../backend/errors.ts';
import useAppRouter from '../../hooks/useAppRouter.tsx';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { useScope } from '../../tenant/TenantProvider.tsx';
import { choiceVersion } from '../VersionChoice.tsx';
import { useSourceChanges, useWorkspaceSources } from '../workspace-sources.ts';

/**
 * Save a copy of a source's dagboard, by its id, into a source the user chooses, or into `fixed`
 * alone, for Use. `onClose` follows the copy, and leaving the dagboard in its source.
 */
export function useSaveCopy({
  source,
  org,
  id,
  fixed,
  onClose,
}: {
  source: Source;
  org: string;
  id: string;
  fixed: string | undefined;
  onClose: () => void;
}) {
  const { workspaceSources } = useBackend();
  const { privateBucket, links } = useScope();
  const { refresh } = useSourceChanges();
  const { push } = useAppRouter();
  const { data: listed } = useWorkspaceSources();
  const targets = (listed?.sources ?? []).filter(
    ({ namespace, status }) => namespace !== source.namespace && status.writable
  );
  const [chosen, setChosen] = useState<string>();
  // The workspace first, once the sources are read
  const to = fixed ?? chosen ?? targets[0]?.namespace;
  const [planned, setPlanned] = useState<CopyDagboardResponse>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The libraries whose check at the workspace's version failed, for the user's choice
  const [choices, setChoices] = useState<LibraryVersionChoice[]>();
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  const conflicts =
    planned !== undefined &&
    planned.data.some(({ state }) => state === 'conflict');
  const title = listed?.sources.find(
    ({ namespace }) => namespace === to
  )?.title;

  // The dagboard's copy into `to`
  const copyInto = (
    to: string,
    as: { dryRun: true } | { trust?: true; align?: true }
  ) => workspaceSources!.copyDagboard({ from: source.namespace, id, to, ...as });
  const trust = source.untrusted ? { trust: true as const } : {};

  // The copy, open
  const opened = (copied: CopyDagboardResponse) => {
    refresh();
    onClose();
    push(
      links.storedDashboard(
        org,
        to === BROWSER_NAMESPACE ? privateBucket : to!,
        copied.id
      )
    );
  };

  // What the copy would carry into the source chosen, read again as the choice changes
  useEffect(() => {
    if (to === undefined) return;
    let current = true;
    setPlanned(undefined);
    setFailed(undefined);
    copyInto(to, { dryRun: true }).then(
      (plan) => current && setPlanned(plan),
      async (error) => {
        const message = await rejectionMessage(error);
        if (current) setFailed(message);
      }
    );
    return () => {
      current = false;
    };
  }, [workspaceSources, source.namespace, id, to]);

  // Into the workspace, on its versions of the git libraries, unless the user chooses otherwise
  const copy = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      const copied = await copyInto(to!, {
        ...trust,
        ...(to === BROWSER_NAMESPACE && { align: true }),
      });
      if (copied.choices !== undefined && copied.choices.length > 0) {
        setChoices(copied.choices);
        setBusy(false);
        return;
      }
      opened(copied);
    } catch (error) {
      setFailed(await rejectionMessage(error));
      setBusy(false);
    }
  };

  // The dagboard copied as built, then the workspace's update to its version of each library
  // chosen, which checks the workspace's other dagboards that use it
  const update = async () => {
    setBusy(true);
    setFailed(undefined);
    try {
      const copied = await copyInto(to!, trust);
      opened(copied);
      const [first, ...rest] = choices!.map(({ repo, dagboard, dagboardTag }) => ({
        repo,
        to: dagboard,
        version: choiceVersion(dagboard, dagboardTag),
      }));
      setActiveOverlay({
        type: 'libraryUpdate',
        ...first!,
        broughtIn: copied.id,
        next: rest,
      });
    } catch (error) {
      setFailed(await rejectionMessage(error));
      setBusy(false);
    }
  };

  // The dagboard left in its source, open there, where it runs as built
  const leave = () => {
    onClose();
    push(links.storedDashboard(org, source.namespace, id));
  };

  return {
    /** The sources it may be copied into: every other source the app may write to. */
    targets,
    /** The source it's copied into, once there is one. */
    to,
    /** The title of the source it's copied into. */
    title,
    /** Chooses the source it's copied into. */
    choose: setChosen,
    /** What the copy would carry, once the dry run answers. */
    planned,
    /** True when the copy would replace other files of the source chosen. */
    conflicts,
    /** Why the dry run or the copy failed. */
    failed,
    /** True while the copy runs. */
    busy,
    /** The libraries the user chooses a version of, once the copy asks. */
    choices,
    copy,
    update,
    leave,
  };
}
