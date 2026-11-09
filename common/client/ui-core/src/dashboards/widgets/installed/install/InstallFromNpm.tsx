// Install from npm: a package's name, and an exact version or none for its latest, which the app
// downloads once the user added a source, and installs only from it, never from a file the user
// picks. With a backend that keeps publishers, a package installs only from one the user allows
// and with provenance. With a backend that checks a package without installing it, Install first
// shows what the checks of its script and stylesheet found, beside where it was built, and
// installs it, that file only, once the user agrees. The edition's shell slot can say why the
// user can't install.
import { Button, Group, Input, Select, Text, TextInput } from '@mantine/core';
import type { ListedPackageSource } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import { useBackend } from '../../../../core/backend/BackendProvider.tsx';
import { useBusyFocus } from '../../../../core/hooks/useBusyFocus.ts';
import { isSubmitEnter } from '../../../../core/utils/keyboard.ts';
import {
  useAllowedPublishers,
  usePackageSources,
} from '../installedWidgets.tsx';
import { sourceName, type SourceKinds } from '../package-sources.ts';
import { useWidgetSources } from '../useWidgetSources.ts';
import { CheckedNpmPackage } from './CheckedNpmPackage.tsx';
import { installHelp } from './install-help.ts';
import { useInstallFromNpm } from './useInstallFromNpm.ts';

/**
 * A package's name, and an exact version or none for its latest, which the app downloads from npm's
 * public registry once the user added it as a source, and, with a backend that keeps publishers,
 * only from one the user allows and with provenance. With more than one source, as an org's
 * own registry beside npm's, the user picks the one it comes from, npm's at first. With a
 * backend that checks a package first, Install shows what the checks found, and the
 * package's own Install installs that file.
 */
export function InstallFromNpm() {
  const { widgets } = useBackend();
  const { data: sources } = usePackageSources();
  const { data: publishers } = useAllowedPublishers();
  const { kinds, words, useCannotInstall } = useWidgetSources();
  const cannotInstall = useCannotInstall();
  const checks = widgets?.sources?.check !== undefined;
  const {
    from,
    spec,
    checked,
    failed,
    done,
    installing,
    checking,
    pick,
    typeSpec,
    cancelCheck,
    submit,
    installChecked,
  } = useInstallFromNpm({ sources, kinds, checks });
  const added = from !== undefined;
  const busy = checks ? checking : installing;
  // Where the check or the install fails, Install takes back the focus
  const installRef = useBusyFocus(busy);

  return (
    <Input.Wrapper
      label={t('Install from npm')}
      description={installHelp(
        from,
        kinds,
        widgets?.publishers &&
          (widgets.publishers.add ? t('you allow') : words.allows)
      )}
    >
      {sources !== undefined && sources.length > 1 && (
        <SourcePicker
          sources={sources}
          kinds={kinds}
          from={from}
          onPick={pick}
        />
      )}
      <Group gap="xs" mt={4} wrap="nowrap">
        <TextInput
          size="xs"
          style={{ flex: 1 }}
          aria-label={t('Package name')}
          // eslint-disable-next-line i18n/no-literal-text -- a package name, as typed
          placeholder="@acme/candlestick"
          value={spec}
          disabled={!added || typeof cannotInstall === 'string'}
          data-testid="npm-package"
          onChange={(event) => typeSpec(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (isSubmitEnter(event) && spec.trim() !== '') void submit();
          }}
        />
        <Button
          variant="default"
          size="xs"
          fw={400}
          leftSection={<CustomIconWrapper icon="tabler:brand-npm" size="sm" />}
          ref={installRef}
          loading={busy}
          disabled={
            !added ||
            spec.trim() === '' ||
            checked !== undefined ||
            typeof cannotInstall === 'string'
          }
          data-testid="install-from-npm"
          onClick={() => void submit()}
        >
          {t('Install')}
        </Button>
      </Group>
      {checked !== undefined && (
        <CheckedNpmPackage
          checked={checked}
          installing={installing}
          onInstall={() => void installChecked(checked.pin)}
          onCancel={cancelCheck}
        />
      )}
      {sources !== undefined && !added && (
        <Text size="xs" c="dimmed" mt={4} data-testid="npm-source-needed">
          {widgets?.sources?.add
            ? t(
                "Add npm's public registry under Package registries first: the app downloads nothing until you do."
              )
            : words.noSource}
        </Text>
      )}
      {/* A source of the edition's own needs no publisher */}
      {added && from.kind === 'npm' && publishers?.length === 0 && (
        <Text size="xs" c="dimmed" mt={4} data-testid="npm-publisher-needed">
          {widgets?.publishers?.add
            ? t('Allow a publisher under Publishers first.')
            : words.noPublisher}
        </Text>
      )}
      {/* Why the user can't install, such as a member of an org without WRITE on its _Widgets bucket */}
      {typeof cannotInstall === 'string' && (
        <Text size="xs" c="dimmed" mt={4} data-testid="npm-install-refused">
          {cannotInstall}
        </Text>
      )}
      {done !== undefined && (
        <Text size="xs" c="dimmed" mt={4} data-testid="npm-installed">
          {done}
        </Text>
      )}
      {failed !== undefined && (
        <Text size="xs" c="red" mt={4} data-testid="npm-install-failed">
          {t("Couldn't install the package: {error}", { error: failed })}
        </Text>
      )}
    </Input.Wrapper>
  );
}

/** The source a package comes from, when there's more than one to pick from. */
function SourcePicker({
  sources,
  kinds,
  from,
  onPick,
}: {
  sources: ListedPackageSource[];
  kinds: SourceKinds;
  from: ListedPackageSource | undefined;
  onPick: (url: string | null) => void;
}) {
  return (
    <Select
      size="xs"
      mt={4}
      aria-label={t('Package registry')}
      data={sources.map((source) => ({
        value: source.url,
        label: sourceName(source, kinds),
      }))}
      value={from?.url ?? null}
      allowDeselect={false}
      data-testid="install-source"
      onChange={onPick}
    />
  );
}
