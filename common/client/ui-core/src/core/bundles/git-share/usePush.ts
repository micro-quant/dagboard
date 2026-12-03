// The state of the app's own commit and push to a repo: the token pasted for its host, the
// commit's message, and how the last push went. A push keeps the token pasted first, through
// the window's token store, and clears the field, then pushes; the push itself carries no token,
// since the backend reads the one the window keeps for the repo's host.
import { useState } from 'react';
import type { HostedRepo, RepoPush } from '@microquant/contracts/bundles';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { useShellSlotsIfAny } from '../../layouts/main-layout/ShellSlots.tsx';
import { rejectionMessage } from '../../backend/errors.ts';
import { useHostToken } from '../HostTokenField.tsx';
import { PUSH_MESSAGE } from '../share-repo.ts';

export function usePush(repo: HostedRepo) {
  const { bundles } = useBackend();
  const { track } = useShellSlotsIfAny();
  const { status, keep, remember, remove } = useHostToken(repo.host);
  const [token, setToken] = useState('');
  const [message, setMessage] = useState(PUSH_MESSAGE);
  const [busy, setBusy] = useState(false);
  const [pushed, setPushed] = useState<RepoPush>();
  const [failed, setFailed] = useState<string>();

  // One step at a time, which says why it failed
  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setFailed(undefined);
    try {
      await step();
    } catch (error) {
      setFailed(await rejectionMessage(error));
    } finally {
      setBusy(false);
    }
  };

  /** Commits and pushes, on top of a branch that moved since the last push only with `onTop`. */
  const push = (onTop: boolean) =>
    run(async () => {
      setPushed(undefined);
      await keep(token);
      setToken('');
      setPushed(
        await bundles!.pushRepo({
          repo,
          message: message.trim(),
          ...(onTop && { onTop }),
        })
      );
      track?.('Dagboard shared', { method: 'git' });
    });

  return {
    status,
    token,
    setToken,
    message,
    setMessage,
    busy,
    pushed,
    failed,
    push,
    remember: (on: boolean) => run(() => remember(on)),
    remove: () => run(remove),
  };
}
