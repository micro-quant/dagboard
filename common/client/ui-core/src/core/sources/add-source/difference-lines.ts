// What Add a source says of the ways a source's environment differs from the workspace's, as its
// preview found them: one line for each release, each floor the environment doesn't meet and
// each place an R library's DESCRIPTION disagrees with the workspace's files, then the packages
// grouped, so a long lock reads as a few lines rather than one per package. And the line of each
// package its preview offers the workspace's own pyenv.json.
import type {
  EnvironmentDifference,
  PackageFix,
} from '@microquant/contracts/sources';
import { formatList, t } from '@microquant/model/core/i18n/locale';

// A runtime's name, which every language writes as it is
const runtimeName = (runtime: string): string =>
  runtime === 'python' ? 'Python' : runtime === 'r' ? 'R' : runtime;

/**
 * What the dialog says of each difference: the releases one by one, the packages off Python's
 * allow-list, those off R's by library, and the others by runtime.
 */
export function differenceLines(
  differences: readonly EnvironmentDifference[]
): string[] {
  const lines: string[] = [];
  const notAllowed: string[] = [];
  const rNotAllowed = new Map<string, string[]>();
  const missing = new Map<string, string[]>();
  const versions = new Map<string, string[]>();
  for (const difference of differences) {
    switch (difference.kind) {
      case 'newer-release': {
        const releases = {
          release: difference.release,
          workspace: difference.workspace,
        };
        lines.push(
          difference.required
            ? t(
                'Its library needs Python environment {release}, and the workspace is on {workspace}.',
                releases
              )
            : t(
                "It was made on Python environment {release}, newer than the workspace's {workspace}.",
                releases
              )
        );
        break;
      }
      case 'older-release': {
        const releases = {
          release: difference.release,
          workspace: difference.workspace,
        };
        lines.push(
          t(
            "It was made on Python environment {release}, older than the workspace's {workspace}.",
            releases
          )
        );
        break;
      }
      case 'not-allowed':
        if (difference.runtime === 'r') {
          const library = difference.library ?? '';
          rNotAllowed.set(library, [
            ...(rNotAllowed.get(library) ?? []),
            difference.package,
          ]);
        } else {
          notAllowed.push(difference.package);
        }
        break;
      case 'missing':
        missing.set(difference.runtime, [
          ...(missing.get(difference.runtime) ?? []),
          `${difference.package} ${difference.version}`,
        ]);
        break;
      case 'version':
        versions.set(difference.runtime, [
          ...(versions.get(difference.runtime) ?? []),
          t('{package} {version} (here {workspace})', difference),
        ]);
        break;
      case 'floor':
        lines.push(floorLine(difference));
        break;
      case 'mismatch':
        lines.push(mismatchLine(difference));
        break;
    }
  }
  if (notAllowed.length > 0) {
    lines.push(
      t(
        "Its library declares {packages}, which dagboard.ai's Python environment doesn't hold.",
        { packages: formatList(notAllowed) }
      )
    );
  }
  for (const [library, packages] of rNotAllowed) {
    lines.push(
      t(
        "Its R library {library} declares {packages}, which dagboard.ai's R environment doesn't hold.",
        { library, packages: formatList(packages) }
      )
    );
  }
  for (const [runtime, packages] of missing) {
    lines.push(
      t('{runtime} packages the workspace lacks: {packages}.', {
        runtime: runtimeName(runtime),
        packages: formatList(packages),
      })
    );
  }
  for (const [runtime, packages] of versions) {
    lines.push(
      t('{runtime} packages at other versions: {packages}.', {
        runtime: runtimeName(runtime),
        packages: formatList(packages),
      })
    );
  }
  return lines;
}

// A floor the environment doesn't meet, Python and R themselves by their names
function floorLine(
  difference: Extract<EnvironmentDifference, { kind: 'floor' }>
): string {
  const values = {
    package:
      difference.package === 'python' && difference.runtime === 'python'
        ? 'Python'
        : difference.package,
    floor: difference.floor,
    version: difference.version,
  };
  if (difference.runtime === 'r') {
    return t(
      "Its R library {library} needs {package} {floor}, and dagboard.ai's R environment has {version}.",
      { ...values, library: difference.library ?? '' }
    );
  }
  return t(
    "Its library needs {package} {floor}, and dagboard.ai's Python environment has {version}.",
    values
  );
}

// A requirement as a line says it: none where there's none, and any version for `*`
const requirementText = (value: string | undefined): string =>
  value === undefined ? t('none') : value === '*' ? t('any version') : value;

// Where an R library's DESCRIPTION disagrees with renv.json or settings.json
function mismatchLine(
  difference: Extract<EnvironmentDifference, { kind: 'mismatch' }>
): string {
  const values = {
    library: difference.library,
    declared: requirementText(difference.declared),
    described: requirementText(difference.described),
  };
  if (difference.file === 'settings.json') {
    return t(
      "Its R library {library}'s DESCRIPTION and settings.json disagree on its version: {described} and {declared}.",
      values
    );
  }
  return difference.package === undefined
    ? t(
        "Its R library {library}'s DESCRIPTION and renv.json disagree on R: {described} and {declared}.",
        values
      )
    : t(
        "Its R library {library}'s DESCRIPTION and renv.json disagree on {package}: {described} and {declared}.",
        { ...values, package: difference.package }
      );
}

/** What the dialog offers for a package the workspace's own pyenv.json lacks: to add it, with the source's floor where it names one. */
export function fixLine({ package: name, version }: PackageFix): string {
  return version === '*'
    ? t("Add {package} to this workspace's pyenv.json", { package: name })
    : t("Add {package} {version} to this workspace's pyenv.json", {
        package: name,
        version,
      });
}
