// Install from npm's state and actions: the source picked, the package typed, and Install. With
// a backend that checks a package first, Install keeps what the checks found, and the checked
// package's own Install installs that file. Picking another source or typing another package
// drops what was checked, and a check still under way then, whose answer would come for a package
// no longer in the form. Once a package is installed, it says so and empties the field, unless the
// user typed another meanwhile.
import { useRef, useState } from 'react';
import type { CheckedPackage, ListedPackageSource } from '@microquant/api-core';
import {
  parsePackageSpec,
  type PackageSpec,
} from '@microquant/contracts/widget-packages';
import { t } from '@microquant/model/core/i18n/locale';

import { rejectionMessage } from '../../../../core/backend/errors.ts';
import {
  useCheckFromSource,
  useInstallFromSource,
} from '../installedWidgets.tsx';
import {
  installedFromName,
  installSource,
  type SourceKinds,
} from '../package-sources.ts';

/**
 * The install's state for the `sources` listed, with the edition's `kinds`, and whether the
 * backend `checks` a package before it installs it.
 */
export function useInstallFromNpm({
  sources,
  kinds,
  checks,
}: {
  sources: ListedPackageSource[] | undefined;
  kinds: SourceKinds;
  checks: boolean;
}) {
  const [picked, setPicked] = useState<string>();
  const from = installSource(sources, picked);
  const { mutateAsync: install, isPending: installing } =
    useInstallFromSource();
  const { mutateAsync: check, isPending: checking } = useCheckFromSource();
  const [spec, setSpec] = useState('');
  const [checked, setChecked] = useState<CheckedPackage>();
  const [failed, setFailed] = useState<string>();
  const [done, setDone] = useState<string>();
  // The form's package and source as the user last set them, counted: a check or an install takes
  // seconds, and the field and the source stay open meanwhile, so an answer asked before the latest
  // change is for a package or source the form no longer shows
  const edits = useRef(0);
  const unchangedSince = (asked: number) => asked === edits.current;

  const installed = (
    name: string,
    version: string,
    source: ListedPackageSource,
    asked: number
  ) => {
    setDone(
      t('Installed {name} {version} from {source}.', {
        name,
        version,
        source: installedFromName(source, kinds),
      })
    );
    if (!unchangedSince(asked)) return;
    setSpec('');
    setChecked(undefined);
  };
  const submit = async () => {
    setFailed(undefined);
    setDone(undefined);
    setChecked(undefined);
    const asked = ++edits.current;
    const source = from!;
    let request: PackageSpec;
    try {
      request = parsePackageSpec(spec);
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
      return;
    }
    try {
      if (checks) {
        const found = await check({ url: source.url, ...request });
        if (unchangedSince(asked)) setChecked(found);
        return;
      }
      const { record } = await install({ url: source.url, ...request });
      // From a source of the edition's own, by the name asked for, which may stand for several
      // packages installed together
      installed(
        source.kind !== 'npm' ? request.name : record.name,
        record.version,
        source,
        asked
      );
    } catch (error) {
      // A check that failed for a package no longer in the form says nothing about the one there
      if (checks && !unchangedSince(asked)) return;
      setFailed(await rejectionMessage(error));
    }
  };
  // The file checked, by its version and SHA-256, from the source it was checked at
  const installChecked = async ({
    name,
    version,
    sha256,
  }: CheckedPackage['pin']) => {
    setFailed(undefined);
    const asked = edits.current;
    const source = from!;
    try {
      await install({ url: source.url, name, version, sha256 });
      installed(name, version, source, asked);
    } catch (error) {
      setFailed(await rejectionMessage(error));
    }
  };

  return {
    from,
    spec,
    checked,
    failed,
    done,
    installing,
    checking,
    /** Picks the source at `url`, dropping what was checked. */
    pick: (url: string | null) => {
      edits.current += 1;
      setPicked(url ?? undefined);
      setChecked(undefined);
    },
    /** Changes the package typed, dropping what was checked. */
    typeSpec: (value: string) => {
      edits.current += 1;
      setSpec(value);
      setChecked(undefined);
    },
    cancelCheck: () => setChecked(undefined),
    submit,
    installChecked,
  };
}
