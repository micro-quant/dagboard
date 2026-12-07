// The window's end of a brick's request that carries a secret's placeholder: the hosts' frame asks
// for the values (pyodide-frame.ts), and the window puts each in only where the secret allows the
// request's host (egress.ts), from this tab's vault, which it asks the user to unlock where it's
// locked. A request that waits for the unlock shares the one dialog with any other that does.
import { t } from '@microquant/model/core/i18n/locale';
import type { EgressRequest, EgressResolution } from '@microquant/pyodide-host/egress';
import { resolveRequest } from './egress.ts';
import { SecretStore } from './secrets.ts';
import { openUnlock } from './UnlockSecrets.tsx';
import { secretVault } from './vault.ts';

const store = new SecretStore();

// The unlock dialog while one is open
let unlocking: Promise<boolean> | undefined;

const unlocked = (): Promise<boolean> => {
  if (secretVault().unlocked) return Promise.resolve(true);
  unlocking ??= openUnlock(t('A Logic Brick is sending one of your secrets. Unlock them to let it.')).finally(() => {
    unlocking = undefined;
  });
  return unlocking;
};

/** The request with the values of the secrets it carries, or why it may not go. */
export function resolveForBrick(request: EgressRequest): Promise<EgressResolution> {
  return resolveRequest(request, {
    list: () => store.list(),
    values: async (names) => {
      if (!(await unlocked())) {
        throw new Error('the secrets are locked: unlock them to send this request, or in Settings, Environments, Secrets');
      }
      return secretVault().values(names);
    },
  });
}
