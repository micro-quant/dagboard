// A package from npm that passed the install's checks, before it's installed, for a backend that
// checks a package without installing it.
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import type { CheckedPackage } from '@microquant/api-core';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { t } from '@microquant/model/core/i18n/locale';

import {
  CodeFindings,
  type CheckedFile,
  type FindingsWords,
} from '../../../../core/bundles/untrusted/CodeFindings.tsx';
import { useBusyFocus } from '../../../../core/hooks/useBusyFocus.ts';
import { BuiltFrom } from '../BuiltFrom.tsx';

/**
 * A package from npm that passed the install's checks, before it's installed: its name and
 * version, where it was built, what the scan of its script and stylesheet found, with the AI review
 * when the user asks, and Install, which installs this file, or Cancel. Neither the scan nor the
 * review stops the install: the user decides.
 */
export function CheckedNpmPackage({
  checked,
  installing,
  onInstall,
  onCancel,
}: {
  checked: CheckedPackage;
  installing: boolean;
  onInstall: () => void;
  onCancel: () => void;
}) {
  const { pin, pkg, provenance } = checked;
  // Where the install fails, the package stays, and Install takes back the focus
  const installRef = useBusyFocus(installing);
  return (
    <Paper withBorder p="xs" mt="xs" data-testid="npm-checked">
      <Stack gap={6}>
        <Text size="sm" fw={500}>
          {pin.name} {pin.version}
        </Text>
        {provenance && <BuiltFrom provenance={provenance} />}
        <Text size="xs" c="dimmed">
          {t(
            "Review what the checks found before installing. They don't block the install."
          )}
        </Text>
        <CodeFindings
          name={`${pin.name} ${pin.version}`}
          description={pkg.manifest.description ?? pkg.manifest.widget.subType}
          files={widgetFiles(pkg)}
          words={PACKAGE_WORDS}
        />
        <Group gap="xs">
          <Button
            size="xs"
            ref={installRef}
            loading={installing}
            data-testid="install-checked"
            onClick={onInstall}
          >
            {t('Install {name} {version}', {
              name: pin.name,
              version: pin.version,
            })}
          </Button>
          <Button
            variant="subtle"
            size="xs"
            disabled={installing}
            data-testid="cancel-checked"
            onClick={onCancel}
          >
            {t('Cancel')}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

/** How the findings name a package's files and what the review gets as their description. */
const PACKAGE_WORDS: FindingsWords = { file: 'file', described: 'package' };

/** A package's script and stylesheet, by the paths its widget.json gives them, which the scan reads as a widget's code. */
const widgetFiles = ({
  manifest,
  script,
  stylesheet,
}: WidgetPackage): CheckedFile[] => [
  { path: manifest.script, text: script },
  ...(manifest.stylesheet !== undefined && stylesheet !== undefined
    ? [{ path: manifest.stylesheet, text: stylesheet }]
    : []),
];
