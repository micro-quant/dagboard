// The publishers' list and its changes: the publisher the user types and Allow, which empties it
// once allowed, and Remove, with why the last change failed, which the next change clears.
import { useState } from 'react';

import { rejectionMessage } from '../../../../core/backend/errors.ts';
import {
  useAllowedPublishers,
  useAllowPublisher,
  useRemoveAllowedPublisher,
} from '../installedWidgets.tsx';

/** The publishers allowed, the one typed, and the changes the user makes to them. */
export function usePublishersEditor() {
  const { data: publishers = [], isPending, error } = useAllowedPublishers();
  const { mutateAsync: allow, isPending: allowing } = useAllowPublisher();
  const { mutateAsync: remove, isPending: removing } =
    useRemoveAllowedPublisher();
  const [publisher, setPublisher] = useState('');
  const [failed, setFailed] = useState<string>();

  /** Makes the change, and says whether it was made. */
  const change = async (request: () => Promise<unknown>) => {
    setFailed(undefined);
    try {
      await request();
      return true;
    } catch (err) {
      setFailed(await rejectionMessage(err));
      return false;
    }
  };
  /** Allows the publisher typed, and says whether it was allowed. */
  const submit = async () => {
    const allowed = await change(() => allow(publisher));
    if (allowed) setPublisher('');
    return allowed;
  };

  return {
    publishers,
    isPending,
    error,
    publisher,
    setPublisher,
    allowing,
    removing,
    failed,
    submit,
    remove: (name: string) => change(() => remove(name)),
  };
}
